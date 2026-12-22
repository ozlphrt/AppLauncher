(() => {
    const CATEGORY_META = {
        simulations: {
            title: 'Simulations',
            badge: 'Simulation',
            desc: 'Emergent artificial life, swarm intelligence, and physics models'
        },
        games: {
            title: 'Games',
            badge: 'Game',
            desc: 'Interactive puzzles, arcade challenges, and strategy games'
        },
        apps: {
            title: 'Apps & Tools',
            badge: 'App',
            desc: 'Web utilities, expense tools, and training applications'
        }
    };

    const CATEGORY_ORDER = ['simulations', 'games', 'apps'];
    const TOKEN_KEY = 'applauncher_gh_pat';
    const REPO_NAME_RE = /^[A-Za-z0-9._-]+$/;

    function detectRepoCoords() {
        const host = window.location.hostname || '';
        const match = /^([^.]+)\.github\.io$/i.exec(host);
        if (match) {
            const parts = window.location.pathname.split('/').filter(Boolean);
            return {
                owner: match[1],
                repo: parts[0] || 'AppLauncher',
                branch: 'main'
            };
        }
        return { owner: 'ozlphrt', repo: 'AppLauncher', branch: 'main' };
    }

    const repoCoords = detectRepoCoords();

    const state = {
        mode: 'local', // 'local' | 'github'
        repoOwner: repoCoords.owner,
        repoName: repoCoords.repo,
        repoBranch: repoCoords.branch,
        githubToken: '',
        dirtyConfig: false,
        pendingScreenshots: new Map(), // relPath -> { dataUrl, base64 }
        removedScreenshots: new Set(), // old-cased paths to delete in tree commit

        config: null,
        existingScreenshots: [],
        publishableFiles: [],
        githubRepos: [],
        githubLoaded: false,
        activeFilter: 'all',
        searchQuery: '',
        imgCacheVersion: Date.now(),
        liveUrl: `https://${repoCoords.owner}.github.io/${repoCoords.repo}/`,
        // Modal state
        editingRepoName: null,
        modalCategory: 'simulations',
        pendingScreenshotDataUrl: null,
        pendingScreenshotFilename: '',
        dragState: null,
        deployPollTimer: null
    };

    // DOM elements
    const el = {
        githubAuthGate: document.getElementById('githubAuthGate'),
        authRepoLabel: document.getElementById('authRepoLabel'),
        githubAuthForm: document.getElementById('githubAuthForm'),
        githubTokenInput: document.getElementById('githubTokenInput'),
        rememberTokenCheckbox: document.getElementById('rememberTokenCheckbox'),
        authError: document.getElementById('authError'),
        connectGithubBtn: document.getElementById('connectGithubBtn'),
        adminWorkspace: document.getElementById('adminWorkspace'),
        topbarControls: document.getElementById('topbarControls'),
        totalCount: document.getElementById('totalCount'),
        liveUrlLink: document.getElementById('liveUrlLink'),
        modePill: document.getElementById('modePill'),
        deployPill: document.getElementById('deployPill'),
        searchInput: document.getElementById('searchInput'),
        toggleHiddenBtn: document.getElementById('toggleHiddenBtn'),
        hiddenCount: document.getElementById('hiddenCount'),
        addProjectBtn: document.getElementById('addProjectBtn'),
        publishBtn: document.getElementById('publishBtn'),
        publishLabel: document.getElementById('publishLabel'),
        publishCount: document.getElementById('publishCount'),
        signOutBtn: document.getElementById('signOutBtn'),
        changesHint: document.getElementById('changesHint'),
        categoryNav: document.getElementById('categoryNav'),
        catCountAll: document.getElementById('catCountAll'),
        catCountSimulations: document.getElementById('catCountSimulations'),
        catCountGames: document.getElementById('catCountGames'),
        catCountApps: document.getElementById('catCountApps'),
        sectionsContainer: document.getElementById('sectionsContainer'),
        hiddenDrawer: document.getElementById('hiddenDrawer'),
        hiddenGrid: document.getElementById('hiddenGrid'),
        closeHiddenBtn: document.getElementById('closeHiddenBtn'),
        // Modal
        appModal: document.getElementById('appModal'),
        modalTitle: document.getElementById('modalTitle'),
        closeModalBtn: document.getElementById('closeModalBtn'),
        cancelModalBtn: document.getElementById('cancelModalBtn'),
        appForm: document.getElementById('appForm'),
        githubPickerGroup: document.getElementById('githubPickerGroup'),
        repoSearchInput: document.getElementById('repoSearchInput'),
        repoPickerStatus: document.getElementById('repoPickerStatus'),
        repoDropdown: document.getElementById('repoDropdown'),
        demoUrlInput: document.getElementById('demoUrlInput'),
        nameInput: document.getElementById('nameInput'),
        repoNameInput: document.getElementById('repoNameInput'),
        categoryControl: document.getElementById('categoryControl'),
        descInput: document.getElementById('descInput'),
        previewImage: document.getElementById('previewImage'),
        previewTitle: document.getElementById('previewTitle'),
        previewBadge: document.getElementById('previewBadge'),
        previewDesc: document.getElementById('previewDesc'),
        screenshotMeta: document.getElementById('screenshotMeta'),
        dropzone: document.getElementById('dropzone'),
        chooseFileBtn: document.getElementById('chooseFileBtn'),
        fileInput: document.getElementById('fileInput'),
        existingScreenshotSelect: document.getElementById('existingScreenshotSelect'),
        saveLocalBtn: document.getElementById('saveLocalBtn'),
        savePublishBtn: document.getElementById('savePublishBtn'),
        toastContainer: document.getElementById('toastContainer')
    };

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatRepoTitle(repoName) {
        return String(repoName || '')
            .replace(/[-_]+/g, ' ')
            .replace(/\b\w/g, ch => ch.toUpperCase())
            .trim();
    }

    function sanitizeBaseName(name, fallback) {
        const cleaned = String(name || '')
            .replace(/\.[^.]+$/, '')
            .replace(/[^A-Za-z0-9._ -]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        return cleaned || fallback;
    }

    function encodeAssetUrl(relPath) {
        if (!relPath) return '';
        if (state.pendingScreenshots.has(relPath)) {
            return state.pendingScreenshots.get(relPath).dataUrl;
        }
        return `${encodeURI(relPath)}?v=${state.imgCacheVersion}`;
    }

    function showToast(message, type = 'info', duration = 4200) {
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        el.toastContainer.appendChild(toast);
        setTimeout(() => toast.remove(), duration);
    }

    function setModePill(mode) {
        if (mode === 'local') {
            el.modePill.textContent = 'Local Server';
            el.modePill.className = 'mode-pill local';
            el.signOutBtn.classList.add('hidden');
            el.saveLocalBtn.textContent = 'Save Locally';
        } else {
            el.modePill.textContent = 'Live GitHub';
            el.modePill.className = 'mode-pill github';
            el.signOutBtn.classList.remove('hidden');
            el.saveLocalBtn.textContent = 'Save Draft';
        }
    }

    // ---- Local server API helpers ----
    async function apiGet(url) {
        const resp = await fetch(url, { cache: 'no-store' });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        return data;
    }

    async function apiPost(url, body) {
        const resp = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-AppLauncher-Admin': '1'
            },
            body: JSON.stringify(body || {})
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        return data;
    }

    // ---- Live GitHub API helpers ----
    async function githubFetch(url, options = {}) {
        const headers = {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            ...(options.headers || {})
        };
        if (state.githubToken) {
            headers.Authorization = `Bearer ${state.githubToken}`;
        }
        return fetch(url, { ...options, headers });
    }

    function syncGithubPublishableFiles() {
        const files = [];
        if (state.dirtyConfig) files.push('apps.config.json');
        for (const relPath of state.pendingScreenshots.keys()) {
            files.push(relPath);
        }
        state.publishableFiles = files.sort();
    }

    function showAuthError(msg) {
        if (!msg) {
            el.authError.textContent = '';
            el.authError.classList.add('hidden');
            return;
        }
        el.authError.textContent = msg;
        el.authError.classList.remove('hidden');
    }

    function showAuthGate(errorMsg = '') {
        el.adminWorkspace.classList.add('hidden');
        el.topbarControls.classList.add('hidden');
        el.modePill.classList.add('hidden');
        el.authRepoLabel.textContent = `${state.repoOwner}/${state.repoName}`;
        el.githubAuthGate.classList.remove('hidden');
        showAuthError(errorMsg);
    }

    async function connectGithubMode(token, remember = null) {
        const cleanToken = String(token || '').trim();
        if (!cleanToken) {
            showAuthGate('Please paste a GitHub Personal Access Token.');
            return false;
        }

        const prevToken = state.githubToken;
        state.githubToken = cleanToken;

        el.connectGithubBtn.disabled = true;
        el.connectGithubBtn.textContent = 'Connecting…';
        showAuthError('');

        try {
            const baseApi = `https://api.github.com/repos/${state.repoOwner}/${state.repoName}`;

            // 1. Validate repo access & push permission
            const repoResp = await githubFetch(`${baseApi}?t=${Date.now()}`);
            if (repoResp.status === 401) {
                throw new Error('Invalid or expired GitHub token.');
            }
            if (!repoResp.ok) {
                throw new Error(`Could not access ${state.repoOwner}/${state.repoName} (HTTP ${repoResp.status}).`);
            }
            const repoData = await repoResp.json();
            if (!repoData.permissions || !repoData.permissions.push) {
                throw new Error(`Token does not have write access (Contents: Read & Write) to ${state.repoOwner}/${state.repoName}.`);
            }
            if (repoData.default_branch) {
                state.repoBranch = repoData.default_branch;
            }

            // 2. Load latest apps.config.json directly from GitHub API (never stale CDN)
            const cfgResp = await githubFetch(
                `${baseApi}/contents/apps.config.json?ref=${encodeURIComponent(state.repoBranch)}&t=${Date.now()}`,
                { headers: { Accept: 'application/vnd.github.raw+json' } }
            );
            if (!cfgResp.ok) {
                throw new Error(`Failed to load apps.config.json from GitHub (HTTP ${cfgResp.status}).`);
            }
            const config = await cfgResp.json();

            // 3. Load screenshots directory listing
            const shotsResp = await githubFetch(
                `${baseApi}/contents/screenshots?ref=${encodeURIComponent(state.repoBranch)}&t=${Date.now()}`
            );
            let existingScreenshots = [];
            if (shotsResp.ok) {
                const entries = await shotsResp.json();
                if (Array.isArray(entries)) {
                    existingScreenshots = entries
                        .filter(e => e.type === 'file' && /\.(png|jpe?g|webp|gif)$/i.test(e.name))
                        .map(e => `screenshots/${e.name}`)
                        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
                }
            }

            // Persist token choice
            if (remember === true) {
                localStorage.setItem(TOKEN_KEY, cleanToken);
                sessionStorage.removeItem(TOKEN_KEY);
            } else if (remember === false) {
                sessionStorage.setItem(TOKEN_KEY, cleanToken);
                localStorage.removeItem(TOKEN_KEY);
            }

            state.mode = 'github';
            state.config = config;
            state.existingScreenshots = existingScreenshots;
            state.dirtyConfig = false;
            state.pendingScreenshots = new Map();
            state.removedScreenshots = new Set();
            state.publishableFiles = [];
            state.githubLoaded = false;
            state.githubRepos = [];

            el.githubAuthGate.classList.add('hidden');
            el.adminWorkspace.classList.remove('hidden');
            el.topbarControls.classList.remove('hidden');
            setModePill('github');
            updateHeaderAndCounts();
            renderSections();
            showToast('Connected to GitHub live', 'success', 2600);
            return true;
        } catch (err) {
            state.githubToken = prevToken;
            showAuthGate(err.message);
            return false;
        } finally {
            el.connectGithubBtn.disabled = false;
            el.connectGithubBtn.textContent = 'Connect to GitHub';
        }
    }

    async function publishToGithub(commitMsg) {
        const baseApi = `https://api.github.com/repos/${state.repoOwner}/${state.repoName}`;
        const branchRef = `heads/${state.repoBranch}`;

        // 1. Get HEAD ref SHA
        const refResp = await githubFetch(`${baseApi}/git/ref/${branchRef}?t=${Date.now()}`);
        if (!refResp.ok) throw new Error(`Failed to read branch ref (HTTP ${refResp.status})`);
        const refData = await refResp.json();
        const headSha = refData.object.sha;

        // 2. Get HEAD commit to obtain base tree SHA
        const commitResp = await githubFetch(`${baseApi}/git/commits/${headSha}`);
        if (!commitResp.ok) throw new Error(`Failed to read HEAD commit (HTTP ${commitResp.status})`);
        const commitData = await commitResp.json();
        const baseTreeSha = commitData.tree.sha;

        const treeEntries = [];

        // 3. Create blobs
        if (state.dirtyConfig) {
            const cfgBlobResp = await githubFetch(`${baseApi}/git/blobs`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    content: JSON.stringify(state.config, null, 2) + '\n',
                    encoding: 'utf-8'
                })
            });
            if (!cfgBlobResp.ok) throw new Error(`Failed to create config blob (HTTP ${cfgBlobResp.status})`);
            const cfgBlob = await cfgBlobResp.json();
            treeEntries.push({
                path: 'apps.config.json',
                mode: '100644',
                type: 'blob',
                sha: cfgBlob.sha
            });
        }

        for (const [relPath, shot] of state.pendingScreenshots.entries()) {
            const cleanPath = relPath.replace(/^\/+/, '');
            const blobResp = await githubFetch(`${baseApi}/git/blobs`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    content: shot.base64,
                    encoding: 'base64'
                })
            });
            if (!blobResp.ok) throw new Error(`Failed to upload ${cleanPath} (HTTP ${blobResp.status})`);
            const blobData = await blobResp.json();
            treeEntries.push({
                path: cleanPath,
                mode: '100644',
                type: 'blob',
                sha: blobData.sha
            });
        }

        for (const oldPath of state.removedScreenshots) {
            treeEntries.push({
                path: oldPath.replace(/^\/+/, ''),
                mode: '100644',
                type: 'blob',
                sha: null
            });
        }

        // 4. Create tree
        const treeResp = await githubFetch(`${baseApi}/git/trees`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                base_tree: baseTreeSha,
                tree: treeEntries
            })
        });
        if (!treeResp.ok) throw new Error(`Failed to create git tree (HTTP ${treeResp.status})`);
        const treeData = await treeResp.json();

        // 5. Create commit
        const newCommitResp = await githubFetch(`${baseApi}/git/commits`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: commitMsg,
                tree: treeData.sha,
                parents: [headSha]
            })
        });
        if (!newCommitResp.ok) throw new Error(`Failed to create commit (HTTP ${newCommitResp.status})`);
        const newCommit = await newCommitResp.json();

        // 6. Advance branch ref
        const patchResp = await githubFetch(`${baseApi}/git/refs/${branchRef}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                sha: newCommit.sha,
                force: false
            })
        });
        if (!patchResp.ok) {
            const errData = await patchResp.json().catch(() => ({}));
            throw new Error(errData.message || `Failed to update branch ref (HTTP ${patchResp.status})`);
        }

        state.dirtyConfig = false;
        state.pendingScreenshots.clear();
        state.removedScreenshots.clear();
        state.publishableFiles = [];

        return { commitHash: newCommit.sha.slice(0, 7) };
    }

    function signOutGithub() {
        localStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(TOKEN_KEY);
        state.githubToken = '';
        state.dirtyConfig = false;
        state.pendingScreenshots.clear();
        state.removedScreenshots.clear();
        state.publishableFiles = [];
        el.githubTokenInput.value = '';
        showAuthGate('');
        showToast('Signed out — token cleared from browser', 'info', 3000);
    }

    // ---- Shared state helpers ----
    function getAppRecord(repoName) {
        const config = state.config || {};
        const overrides = config.overrides || {};
        const ov = overrides[repoName] || {};
        const username = config.githubUsername || state.repoOwner || 'ozlphrt';
        return {
            repoName,
            name: ov.name || formatRepoTitle(repoName),
            category: CATEGORY_META[ov.category] ? ov.category : 'games',
            demoUrl: ov.demoUrl || `https://${username}.github.io/${repoName}/`,
            description: ov.description || 'Interactive web application.',
            screenshot: ov.screenshot || `screenshots/${repoName}.png`
        };
    }

    function getVisibleApps() {
        const pinned = (state.config && state.config.pinnedApps) || [];
        const hiddenSet = new Set((state.config && state.config.hiddenApps) || []);
        return pinned.filter(name => !hiddenSet.has(name)).map(getAppRecord);
    }

    function updateHeaderAndCounts() {
        const apps = getVisibleApps();
        const hidden = (state.config && state.config.hiddenApps) || [];

        const counts = {
            all: apps.length,
            simulations: apps.filter(a => a.category === 'simulations').length,
            games: apps.filter(a => a.category === 'games').length,
            apps: apps.filter(a => a.category === 'apps').length
        };

        el.totalCount.textContent = `${counts.all} projects`;
        el.catCountAll.textContent = counts.all;
        el.catCountSimulations.textContent = counts.simulations;
        el.catCountGames.textContent = counts.games;
        el.catCountApps.textContent = counts.apps;
        el.hiddenCount.textContent = hidden.length;

        const pubCount = state.publishableFiles.length;
        el.publishCount.textContent = pubCount;
        el.publishBtn.disabled = pubCount === 0;
        if (pubCount > 0) {
            el.changesHint.textContent = `Unpublished changes: ${state.publishableFiles.join(', ')}`;
        } else {
            el.changesHint.textContent = 'Drag cards to reorder within or across categories, or click Edit to swap screenshots.';
        }

        el.liveUrlLink.href = state.liveUrl;
    }

    function renderSections() {
        const allApps = getVisibleApps();
        const query = state.searchQuery.trim().toLowerCase();

        const filtered = query
            ? allApps.filter(a =>
                a.name.toLowerCase().includes(query) ||
                a.repoName.toLowerCase().includes(query) ||
                a.description.toLowerCase().includes(query)
            )
            : allApps;

        const categoriesToShow = state.activeFilter === 'all' ? CATEGORY_ORDER : [state.activeFilter];
        let html = '';

        for (const catKey of categoriesToShow) {
            const meta = CATEGORY_META[catKey];
            const appsInCat = filtered.filter(a => a.category === catKey);
            if (appsInCat.length === 0 && (query || state.activeFilter !== 'all')) continue;

            const cardsHtml = appsInCat.map((app, idx) => `
                <article
                    class="app-card"
                    data-draggable="${query ? 'false' : 'true'}"
                    data-repo="${escapeHtml(app.repoName)}"
                    data-category="${escapeHtml(catKey)}"
                >
                    <div class="card-actions">
                        <div class="action-group">
                            ${query ? '' : '<span class="drag-handle-pill" title="Drag card to move">⋮⋮</span>'}
                            <button type="button" class="card-action-btn" data-action="move-left" title="Move left" ${query || idx === 0 ? 'disabled' : ''}>←</button>
                            <button type="button" class="card-action-btn" data-action="move-right" title="Move right" ${query || idx === appsInCat.length - 1 ? 'disabled' : ''}>→</button>
                        </div>
                        <div class="action-group">
                            <button type="button" class="card-action-btn" data-action="edit">Edit</button>
                            <button type="button" class="card-action-btn danger" data-action="hide" title="Hide from showcase">Hide</button>
                            <a href="${escapeHtml(app.demoUrl)}" target="_blank" class="card-action-btn" title="Open demo">↗</a>
                        </div>
                    </div>
                    <div class="app-card-image" style="background-image: url('${escapeHtml(encodeAssetUrl(app.screenshot))}')"></div>
                    <div class="app-card-overlay">
                        <div class="card-header-row">
                            <h3 class="card-title">${escapeHtml(app.name)}</h3>
                            <span class="card-cat-badge">${escapeHtml(meta.badge)}</span>
                        </div>
                        <p class="card-desc">${escapeHtml(app.description)}</p>
                    </div>
                </article>
            `).join('');

            html += `
                <section class="category-section" data-section="${escapeHtml(catKey)}">
                    <div class="section-header">
                        <div>
                            <div class="section-title-row">
                                <h2 class="section-title">${escapeHtml(meta.title)}</h2>
                                <span class="section-count">${appsInCat.length}</span>
                            </div>
                            <p class="section-desc">${escapeHtml(meta.desc)}</p>
                        </div>
                    </div>
                    <div class="section-grid">${cardsHtml}</div>
                </section>
            `;
        }

        if (!html) {
            html = `<div class="empty-state">No projects match your current filter.</div>`;
        }

        el.sectionsContainer.innerHTML = html;
        bindCardEvents();
        renderHiddenDrawer();
    }

    function renderHiddenDrawer() {
        const hidden = (state.config && state.config.hiddenApps) || [];
        if (hidden.length === 0) {
            el.hiddenGrid.innerHTML = `<div class="empty-state">No hidden projects.</div>`;
            return;
        }
        el.hiddenGrid.innerHTML = hidden.map(repoName => {
            const ov = (state.config.overrides && state.config.overrides[repoName]) || {};
            const label = ov.name || repoName;
            return `
                <div class="hidden-item">
                    <span class="hidden-item-name" title="${escapeHtml(repoName)}">${escapeHtml(label)}</span>
                    <button type="button" class="btn btn-ghost btn-sm" data-restore="${escapeHtml(repoName)}">Restore</button>
                </div>
            `;
        }).join('');

        el.hiddenGrid.querySelectorAll('[data-restore]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const repoName = btn.dataset.restore;
                if (state.mode === 'github') {
                    state.config.hiddenApps = (state.config.hiddenApps || []).filter(n => n !== repoName);
                    if (!state.config.pinnedApps) state.config.pinnedApps = [];
                    if (!state.config.pinnedApps.includes(repoName)) state.config.pinnedApps.push(repoName);
                    state.dirtyConfig = true;
                    syncGithubPublishableFiles();
                    updateHeaderAndCounts();
                    renderSections();
                    showToast(`Restored ${repoName} (click Publish to push)`, 'success');
                    return;
                }
                try {
                    const res = await apiPost('/api/unhide-app', { repoName });
                    state.config = res.config;
                    state.publishableFiles = res.publishableFiles || [];
                    updateHeaderAndCounts();
                    renderSections();
                    showToast(`Restored ${repoName}`, 'success');
                } catch (err) {
                    showToast(`Failed to restore ${repoName}: ${err.message}`, 'error');
                }
            });
        });
    }

    function bindCardEvents() {
        el.sectionsContainer.querySelectorAll('.app-card').forEach(card => {
            const repoName = card.dataset.repo;
            const category = card.dataset.category;

            card.querySelector('[data-action="edit"]').addEventListener('click', e => {
                e.stopPropagation();
                openModal(repoName);
            });

            card.querySelector('[data-action="hide"]').addEventListener('click', async e => {
                e.stopPropagation();
                if (state.mode === 'github') {
                    state.config.pinnedApps = (state.config.pinnedApps || []).filter(n => n !== repoName);
                    if (!state.config.hiddenApps) state.config.hiddenApps = [];
                    if (!state.config.hiddenApps.includes(repoName)) state.config.hiddenApps.push(repoName);
                    state.dirtyConfig = true;
                    syncGithubPublishableFiles();
                    updateHeaderAndCounts();
                    renderSections();
                    showToast(`Hidden ${repoName} (click Publish to push)`, 'success');
                    return;
                }
                try {
                    const res = await apiPost('/api/hide-app', { repoName });
                    state.config = res.config;
                    state.publishableFiles = res.publishableFiles || [];
                    updateHeaderAndCounts();
                    renderSections();
                    showToast(`Hidden ${repoName}`, 'success');
                } catch (err) {
                    showToast(`Failed to hide ${repoName}: ${err.message}`, 'error');
                }
            });

            card.querySelector('[data-action="move-left"]').addEventListener('click', e => {
                e.stopPropagation();
                moveCardByOffset(repoName, category, -1);
            });

            card.querySelector('[data-action="move-right"]').addEventListener('click', e => {
                e.stopPropagation();
                moveCardByOffset(repoName, category, 1);
            });

            // Pointer Events drag & drop (smooth live reorder + cross-category move)
            card.addEventListener('pointerdown', e => {
                if (e.button !== 0) return;
                if (state.searchQuery.trim()) return;
                if (e.target.closest('.card-actions')) return;
                startCardDrag(e, card, repoName, category);
            });
        });
    }

    function startCardDrag(startEvent, card, repoName, originCategory) {
        const startX = startEvent.clientX;
        const startY = startEvent.clientY;
        const cardRect = card.getBoundingClientRect();
        const offsetX = startX - cardRect.left;
        const offsetY = startY - cardRect.top;

        let active = false;
        let ghost = null;
        let placeholder = null;
        let lastClientY = startY;
        let scrollRaf = null;
        let currentHighlightedGrid = null;

        function clearGridHighlight() {
            if (currentHighlightedGrid) {
                currentHighlightedGrid.classList.remove('drag-target-section');
                currentHighlightedGrid = null;
            }
        }

        function updateGhostCategoryBadge(targetCategory) {
            if (!ghost || !CATEGORY_META[targetCategory]) return;
            const badge = ghost.querySelector('.card-cat-badge');
            if (badge) badge.textContent = CATEGORY_META[targetCategory].badge;
        }

        function startAutoScroll() {
            function tick() {
                if (!active) return;
                const edge = 80;
                const maxSpeed = 14;
                const vh = window.innerHeight;
                if (lastClientY < edge) {
                    const ratio = (edge - lastClientY) / edge;
                    window.scrollBy(0, -Math.ceil(maxSpeed * ratio));
                } else if (lastClientY > vh - edge) {
                    const ratio = (lastClientY - (vh - edge)) / edge;
                    window.scrollBy(0, Math.ceil(maxSpeed * ratio));
                }
                scrollRaf = requestAnimationFrame(tick);
            }
            scrollRaf = requestAnimationFrame(tick);
        }

        function stopAutoScroll() {
            if (scrollRaf !== null) {
                cancelAnimationFrame(scrollRaf);
                scrollRaf = null;
            }
        }

        function activateDrag() {
            active = true;
            document.body.classList.add('is-dragging');

            ghost = card.cloneNode(true);
            ghost.className = 'drag-ghost';
            ghost.style.width = `${cardRect.width}px`;
            ghost.style.height = `${cardRect.height}px`;
            ghost.style.left = `${cardRect.left}px`;
            ghost.style.top = `${cardRect.top}px`;
            const ghostActions = ghost.querySelector('.card-actions');
            if (ghostActions) ghostActions.remove();
            document.body.appendChild(ghost);

            placeholder = document.createElement('div');
            placeholder.className = 'card-drop-placeholder';
            placeholder.dataset.repo = repoName;

            card.replaceWith(placeholder);
            state.dragState = { repoName, originCategory };
            startAutoScroll();
        }

        function updateDropTarget(clientX, clientY) {
            const hit = document.elementFromPoint(clientX, clientY);
            if (!hit) return;

            const overCard = hit.closest('.app-card');
            const overGrid = hit.closest('.section-grid');

            if (overGrid && overGrid !== currentHighlightedGrid) {
                clearGridHighlight();
                const sectionEl = overGrid.closest('.category-section');
                if (sectionEl && sectionEl.dataset.section !== originCategory) {
                    overGrid.classList.add('drag-target-section');
                    currentHighlightedGrid = overGrid;
                }
            } else if (!overGrid) {
                clearGridHighlight();
            }

            if (overCard && overCard !== placeholder) {
                const targetGrid = overCard.closest('.section-grid');
                if (!targetGrid) return;
                const targetSection = targetGrid.closest('.category-section');
                const targetCategory = targetSection ? targetSection.dataset.section : originCategory;

                if (placeholder.parentElement === targetGrid) {
                    const pos = placeholder.compareDocumentPosition(overCard);
                    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
                        overCard.after(placeholder);
                    } else if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
                        overCard.before(placeholder);
                    }
                } else {
                    const rect = overCard.getBoundingClientRect();
                    const centerX = rect.left + rect.width / 2;
                    if (clientX < centerX) {
                        overCard.before(placeholder);
                    } else {
                        overCard.after(placeholder);
                    }
                    updateGhostCategoryBadge(targetCategory);
                }
            } else if (overGrid && placeholder.parentElement !== overGrid) {
                overGrid.appendChild(placeholder);
                const targetSection = overGrid.closest('.category-section');
                if (targetSection) {
                    updateGhostCategoryBadge(targetSection.dataset.section);
                }
            }
        }

        function cleanup() {
            stopAutoScroll();
            clearGridHighlight();
            document.body.classList.remove('is-dragging');
            if (ghost) {
                ghost.remove();
                ghost = null;
            }
            state.dragState = null;
            document.removeEventListener('pointermove', onPointerMove);
            document.removeEventListener('pointerup', onPointerUp);
            document.removeEventListener('pointercancel', onCancel);
            document.removeEventListener('keydown', onKeyDown);
        }

        function onPointerMove(e) {
            lastClientY = e.clientY;
            if (!active) {
                if (Math.hypot(e.clientX - startX, e.clientY - startY) <= 6) return;
                activateDrag();
            }
            e.preventDefault();
            ghost.style.left = `${e.clientX - offsetX}px`;
            ghost.style.top = `${e.clientY - offsetY}px`;
            updateDropTarget(e.clientX, e.clientY);
        }

        function onCancel() {
            const wasActive = active;
            cleanup();
            if (wasActive) renderSections();
        }

        function onKeyDown(e) {
            if (e.key === 'Escape' && active) {
                e.preventDefault();
                onCancel();
            }
        }

        async function onPointerUp() {
            if (!active) {
                cleanup();
                return;
            }

            const targetSection = placeholder && placeholder.closest('.category-section');
            const targetCategory = targetSection ? targetSection.dataset.section : originCategory;

            const domOrders = {};
            el.sectionsContainer.querySelectorAll('.category-section').forEach(sec => {
                const cat = sec.dataset.section;
                const grid = sec.querySelector('.section-grid');
                if (!grid) return;
                domOrders[cat] = Array.from(grid.children)
                    .map(child => child.dataset && child.dataset.repo)
                    .filter(Boolean);
            });

            cleanup();

            const originalPinned = [...(state.config.pinnedApps || [])];
            let newPinned;

            if (state.activeFilter === 'all') {
                const seen = new Set();
                newPinned = [];
                for (const catKey of CATEGORY_ORDER) {
                    for (const name of (domOrders[catKey] || [])) {
                        if (!seen.has(name)) {
                            seen.add(name);
                            newPinned.push(name);
                        }
                    }
                }
                for (const name of originalPinned) {
                    if (!seen.has(name)) {
                        seen.add(name);
                        newPinned.push(name);
                    }
                }
            } else {
                const catOrder = domOrders[state.activeFilter] || [];
                const catSet = new Set(catOrder);
                let cursor = 0;
                newPinned = originalPinned.map(name => (catSet.has(name) ? catOrder[cursor++] : name));
            }

            const orderChanged = newPinned.length !== originalPinned.length ||
                newPinned.some((n, i) => n !== originalPinned[i]);
            const categoryChanged = targetCategory !== originCategory;

            if (!orderChanged && !categoryChanged) {
                renderSections();
                return;
            }

            await applyReorder(newPinned, categoryChanged ? { repoName, category: targetCategory } : null);
        }

        document.addEventListener('pointermove', onPointerMove, { passive: false });
        document.addEventListener('pointerup', onPointerUp);
        document.addEventListener('pointercancel', onCancel);
        document.addEventListener('keydown', onKeyDown);
    }

    async function applyReorder(newPinned, categoryUpdate = null) {
        const toastMsg = categoryUpdate
            ? `Moved ${getAppRecord(categoryUpdate.repoName).name} to ${CATEGORY_META[categoryUpdate.category].title}`
            : 'Order updated';

        if (state.mode === 'github') {
            state.config.pinnedApps = newPinned;
            if (categoryUpdate) {
                if (!state.config.overrides) state.config.overrides = {};
                if (!state.config.overrides[categoryUpdate.repoName]) {
                    state.config.overrides[categoryUpdate.repoName] = {};
                }
                state.config.overrides[categoryUpdate.repoName].category = categoryUpdate.category;
            }
            state.dirtyConfig = true;
            syncGithubPublishableFiles();
            updateHeaderAndCounts();
            renderSections();
            showToast(toastMsg, 'success', 2200);
            return;
        }

        const body = { pinnedApps: newPinned };
        if (categoryUpdate) body.categoryUpdate = categoryUpdate;

        try {
            const res = await apiPost('/api/reorder-apps', body);
            state.config = res.config || { ...state.config, pinnedApps: newPinned };
            state.publishableFiles = res.publishableFiles || [];
            updateHeaderAndCounts();
            renderSections();
            showToast(toastMsg, 'success', 2200);
        } catch (err) {
            renderSections();
            showToast(`Reorder failed: ${err.message}`, 'error');
        }
    }

    async function moveCardByOffset(repoName, category, delta) {
        const pinned = state.config.pinnedApps || [];
        const hiddenSet = new Set(state.config.hiddenApps || []);
        const catList = pinned.filter(name => !hiddenSet.has(name) && getAppRecord(name).category === category);
        const idx = catList.indexOf(repoName);
        const targetIdx = idx + delta;
        if (idx === -1 || targetIdx < 0 || targetIdx >= catList.length) return;
        await reorderWithinCategory(category, repoName, catList[targetIdx]);
    }

    async function reorderWithinCategory(category, draggedRepo, targetRepo) {
        const originalPinned = [...(state.config.pinnedApps || [])];
        const hiddenSet = new Set(state.config.hiddenApps || []);
        const catOrder = originalPinned.filter(name => !hiddenSet.has(name) && getAppRecord(name).category === category);

        const fromIdx = catOrder.indexOf(draggedRepo);
        const toIdx = catOrder.indexOf(targetRepo);
        if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

        catOrder.splice(fromIdx, 1);
        catOrder.splice(toIdx, 0, draggedRepo);

        let catCursor = 0;
        const catSet = new Set(catOrder);
        const newPinned = originalPinned.map(name => (catSet.has(name) ? catOrder[catCursor++] : name));
        await applyReorder(newPinned, null);
    }

    function populateExistingScreenshots() {
        const currentVal = el.existingScreenshotSelect.value;
        el.existingScreenshotSelect.innerHTML = `<option value="">— Select existing screenshot —</option>` +
            state.existingScreenshots.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s.replace(/^screenshots\//, ''))}</option>`).join('');
        if (currentVal && state.existingScreenshots.includes(currentVal)) {
            el.existingScreenshotSelect.value = currentVal;
        }
    }

    // GitHub Repo Picker (dual mode)
    async function loadGithubRepos() {
        if (state.githubLoaded) return;
        el.repoPickerStatus.textContent = 'Fetching…';
        try {
            let repos = [];
            if (state.mode === 'local') {
                const data = await apiGet('/api/github-repos');
                repos = data.repos || [];
            } else {
                const username = (state.config && state.config.githubUsername) || state.repoOwner || 'ozlphrt';
                const apiUrl = `https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=updated&per_page=100`;
                let resp = await githubFetch(apiUrl);
                if (!resp.ok) {
                    resp = await fetch(apiUrl);
                }
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const raw = await resp.json();
                if (Array.isArray(raw)) {
                    repos = raw.map(r => ({
                        name: r.name,
                        description: r.description || '',
                        homepage: r.homepage || '',
                        has_pages: Boolean(r.has_pages),
                        private: Boolean(r.private),
                        updated_at: r.updated_at || '',
                        defaultDemoUrl: r.homepage || `https://${username}.github.io/${r.name}/`
                    }));
                }
            }
            state.githubRepos = repos;
            state.githubLoaded = true;
            el.repoPickerStatus.textContent = `${getUnpinnedGithubRepos().length} unpinned`;
        } catch (err) {
            el.repoPickerStatus.textContent = 'Offline';
        }
    }

    function getUnpinnedGithubRepos() {
        const pinnedSet = new Set((state.config && state.config.pinnedApps) || []);
        return state.githubRepos.filter(r => !pinnedSet.has(r.name));
    }

    function renderRepoDropdown() {
        const q = el.repoSearchInput.value.trim().toLowerCase();
        const unpinned = getUnpinnedGithubRepos();
        const matches = (q
            ? unpinned.filter(r => r.name.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q))
            : unpinned
        ).slice(0, 25);

        if (matches.length === 0) {
            el.repoDropdown.innerHTML = `<div class="repo-empty">${state.githubLoaded ? 'No matching unpinned repos.' : 'Loading repos…'}</div>`;
            return;
        }

        el.repoDropdown.innerHTML = matches.map(r => `
            <button type="button" class="repo-option" data-repo-name="${escapeHtml(r.name)}">
                <div class="repo-option-top">
                    <span class="repo-option-name">${escapeHtml(r.name)}</span>
                    ${r.has_pages ? '<span class="repo-option-tag">Pages</span>' : ''}
                </div>
                <span class="repo-option-desc">${escapeHtml(r.description || r.defaultDemoUrl)}</span>
            </button>
        `).join('');

        el.repoDropdown.querySelectorAll('.repo-option').forEach(btn => {
            btn.addEventListener('click', () => {
                const repo = state.githubRepos.find(r => r.name === btn.dataset.repoName);
                if (!repo) return;
                el.repoNameInput.value = repo.name;
                el.nameInput.value = formatRepoTitle(repo.name);
                el.demoUrlInput.value = repo.defaultDemoUrl;
                el.descInput.value = repo.description || '';
                el.repoSearchInput.value = repo.name;
                el.repoDropdown.classList.add('hidden');
                updateLivePreview();
            });
        });
    }

    function setModalCategory(cat) {
        state.modalCategory = CATEGORY_META[cat] ? cat : 'simulations';
        el.categoryControl.querySelectorAll('.seg-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.category === state.modalCategory);
        });
        updateLivePreview();
    }

    function updateLivePreview() {
        const meta = CATEGORY_META[state.modalCategory] || CATEGORY_META.simulations;
        el.previewTitle.textContent = el.nameInput.value.trim() || 'Project Name';
        el.previewBadge.textContent = meta.badge;
        el.previewDesc.textContent = el.descInput.value.trim() || 'Short description appears here.';

        if (state.pendingScreenshotDataUrl) {
            el.previewImage.style.backgroundImage = `url('${state.pendingScreenshotDataUrl}')`;
        } else if (el.existingScreenshotSelect.value) {
            el.previewImage.style.backgroundImage = `url('${encodeAssetUrl(el.existingScreenshotSelect.value)}')`;
        } else {
            el.previewImage.style.backgroundImage = 'none';
        }
    }

    function openModal(repoName = null) {
        state.editingRepoName = repoName;
        state.pendingScreenshotDataUrl = null;
        state.pendingScreenshotFilename = '';
        el.fileInput.value = '';
        el.repoSearchInput.value = '';
        el.repoDropdown.classList.add('hidden');
        populateExistingScreenshots();

        if (repoName) {
            const rec = getAppRecord(repoName);
            el.modalTitle.textContent = `Edit ${rec.name}`;
            el.githubPickerGroup.classList.add('hidden');
            el.demoUrlInput.value = rec.demoUrl;
            el.nameInput.value = rec.name;
            el.repoNameInput.value = rec.repoName;
            el.descInput.value = rec.description;
            setModalCategory(rec.category);
            if (state.existingScreenshots.includes(rec.screenshot)) {
                el.existingScreenshotSelect.value = rec.screenshot;
            } else {
                el.existingScreenshotSelect.value = '';
            }
            el.screenshotMeta.textContent = rec.screenshot;
        } else {
            el.modalTitle.textContent = 'Add Project';
            el.githubPickerGroup.classList.remove('hidden');
            el.demoUrlInput.value = '';
            el.nameInput.value = '';
            el.repoNameInput.value = '';
            el.descInput.value = '';
            el.existingScreenshotSelect.value = '';
            el.screenshotMeta.textContent = 'No image selected yet';
            setModalCategory('simulations');
            loadGithubRepos();
        }

        el.appModal.classList.remove('hidden');
        updateLivePreview();
        setTimeout(() => {
            (repoName ? el.nameInput : el.demoUrlInput).focus();
        }, 40);
    }

    function closeModal() {
        el.appModal.classList.add('hidden');
        el.repoDropdown.classList.add('hidden');
    }

    function processImageFile(file) {
        if (!file || !file.type.startsWith('image/')) {
            showToast('Please provide a valid image file (PNG, JPG, or WebP).', 'error');
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const maxW = 1600;
                let w = img.naturalWidth;
                let h = img.naturalHeight;
                if (w > maxW) {
                    h = Math.round(h * (maxW / w));
                    w = maxW;
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                canvas.getContext('2d').drawImage(img, 0, 0, w, h);

                const dataUrl = canvas.toDataURL('image/png');
                const approxKB = Math.round((dataUrl.length * 0.75) / 1024);
                state.pendingScreenshotDataUrl = dataUrl;
                state.pendingScreenshotFilename = el.repoNameInput.value.trim() || file.name || 'screenshot';
                el.screenshotMeta.textContent = `Ready: ${w}×${h} px (~${approxKB} KB PNG)`;
                updateLivePreview();
                showToast('Screenshot loaded into preview', 'success', 2000);
            };
            img.onerror = () => showToast('Could not decode the pasted/dropped image.', 'error');
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    }

    async function saveAppFromModal(alsoPublish = false) {
        const repoName = el.repoNameInput.value.trim();
        const name = el.nameInput.value.trim();
        const demoUrl = el.demoUrlInput.value.trim();
        const description = el.descInput.value.trim();
        const originalRepoName = state.editingRepoName || '';

        if (!repoName || !REPO_NAME_RE.test(repoName)) {
            showToast('Enter a valid Repo Key (letters, numbers, ., _, -).', 'error');
            el.repoNameInput.focus();
            return;
        }
        if (!name) {
            showToast('Enter a Display Name.', 'error');
            el.nameInput.focus();
            return;
        }

        el.saveLocalBtn.disabled = true;
        el.savePublishBtn.disabled = true;

        try {
            if (state.mode === 'github') {
                const config = state.config;
                if (!Array.isArray(config.pinnedApps)) config.pinnedApps = [];
                if (!Array.isArray(config.hiddenApps)) config.hiddenApps = [];
                if (!config.overrides || typeof config.overrides !== 'object') config.overrides = {};
                const username = config.githubUsername || state.repoOwner || 'ozlphrt';

                let finalScreenshot = '';
                if (state.pendingScreenshotDataUrl) {
                    const match = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(state.pendingScreenshotDataUrl);
                    if (!match) throw new Error('Invalid image data URL.');
                    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
                    const baseName = sanitizeBaseName(repoName, repoName);
                    finalScreenshot = `screenshots/${baseName}.${ext}`;

                    // Handle case-only collision in existingScreenshots
                    for (const existing of state.existingScreenshots) {
                        if (existing.toLowerCase() === finalScreenshot.toLowerCase() && existing !== finalScreenshot) {
                            state.removedScreenshots.add(existing);
                        }
                    }

                    state.pendingScreenshots.set(finalScreenshot, {
                        dataUrl: state.pendingScreenshotDataUrl,
                        base64: match[2]
                    });
                    if (!state.existingScreenshots.includes(finalScreenshot)) {
                        state.existingScreenshots.push(finalScreenshot);
                        state.existingScreenshots.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
                    }
                } else if (el.existingScreenshotSelect.value) {
                    finalScreenshot = el.existingScreenshotSelect.value;
                } else if (config.overrides[repoName] && config.overrides[repoName].screenshot) {
                    finalScreenshot = config.overrides[repoName].screenshot;
                } else if (originalRepoName && config.overrides[originalRepoName] && config.overrides[originalRepoName].screenshot) {
                    finalScreenshot = config.overrides[originalRepoName].screenshot;
                } else {
                    finalScreenshot = `screenshots/${repoName}.png`;
                }

                if (originalRepoName && originalRepoName !== repoName) {
                    const idx = config.pinnedApps.indexOf(originalRepoName);
                    if (idx !== -1) config.pinnedApps[idx] = repoName;
                    delete config.overrides[originalRepoName];
                    config.hiddenApps = config.hiddenApps.filter(n => n !== originalRepoName);
                    const seen = new Set();
                    config.pinnedApps = config.pinnedApps.filter(n => (seen.has(n) ? false : (seen.add(n), true)));
                }

                config.hiddenApps = config.hiddenApps.filter(n => n !== repoName);
                if (!config.pinnedApps.includes(repoName)) {
                    config.pinnedApps.push(repoName);
                }

                config.overrides[repoName] = {
                    name,
                    category: state.modalCategory,
                    demoUrl: demoUrl || `https://${username}.github.io/${repoName}/`,
                    description,
                    screenshot: finalScreenshot
                };

                state.dirtyConfig = true;
                state.imgCacheVersion = Date.now();
                syncGithubPublishableFiles();
                updateHeaderAndCounts();
                renderSections();
                closeModal();
                showToast(`Saved ${name} to draft`, 'success');

                if (alsoPublish) {
                    const actionWord = originalRepoName ? 'Update' : 'Add';
                    await publishChanges(`${actionWord} ${name}`);
                }
                return;
            }

            // Local Server Mode
            const payload = {
                repoName,
                originalRepoName,
                name,
                category: state.modalCategory,
                demoUrl,
                description,
                screenshot: el.existingScreenshotSelect.value || ''
            };
            if (state.pendingScreenshotDataUrl) {
                payload.screenshotDataUrl = state.pendingScreenshotDataUrl;
                payload.screenshotFilename = repoName;
            }

            const res = await apiPost('/api/save-app', payload);
            state.config = res.config;
            state.existingScreenshots = res.existingScreenshots || state.existingScreenshots;
            state.publishableFiles = res.publishableFiles || [];
            state.imgCacheVersion = Date.now();

            updateHeaderAndCounts();
            renderSections();
            closeModal();
            showToast(`Saved ${name} locally`, 'success');

            if (alsoPublish) {
                const actionWord = originalRepoName ? 'Update' : 'Add';
                await publishChanges(`${actionWord} ${name}`);
            }
        } catch (err) {
            showToast(`Save failed: ${err.message}`, 'error');
        } finally {
            el.saveLocalBtn.disabled = false;
            el.savePublishBtn.disabled = false;
        }
    }

    function setDeployPill(text, cls = '', href = '') {
        el.deployPill.textContent = text;
        el.deployPill.className = `deploy-pill ${cls}`;
        if (href) {
            el.deployPill.style.cursor = 'pointer';
            el.deployPill.onclick = () => window.open(href, '_blank');
        } else {
            el.deployPill.style.cursor = 'default';
            el.deployPill.onclick = null;
        }
    }

    async function fetchDeployStatus() {
        if (state.mode === 'local') {
            return apiGet('/api/deploy-status');
        }
        const resp = await fetch(
            `https://api.github.com/repos/${state.repoOwner}/${state.repoName}/actions/runs?per_page=1&t=${Date.now()}`,
            { headers: { Accept: 'application/vnd.github+json' } }
        );
        if (!resp.ok) return { ok: false };
        const data = await resp.json();
        const run = data.workflow_runs && data.workflow_runs[0];
        if (!run) return { ok: true, run: null };
        return {
            ok: true,
            run: {
                status: run.status,
                conclusion: run.conclusion,
                url: run.html_url
            }
        };
    }

    function startDeployPolling() {
        if (state.deployPollTimer) clearInterval(state.deployPollTimer);
        const startedAt = Date.now();
        const maxMs = 120000;

        setDeployPill('Deploying…', 'deploying');

        state.deployPollTimer = setInterval(async () => {
            if (Date.now() - startedAt > maxMs) {
                clearInterval(state.deployPollTimer);
                state.deployPollTimer = null;
                setDeployPill('Check Actions ↗', 'deploying', `https://github.com/${state.repoOwner}/${state.repoName}/actions`);
                return;
            }
            try {
                const data = await fetchDeployStatus();
                if (!data.ok || !data.run) return;
                const run = data.run;
                if (run.status === 'completed') {
                    clearInterval(state.deployPollTimer);
                    state.deployPollTimer = null;
                    if (run.conclusion === 'success') {
                        setDeployPill('Live ✓', 'live', state.liveUrl);
                        showToast('GitHub Pages deploy succeeded — site is live!', 'success', 5500);
                    } else {
                        setDeployPill(`Deploy ${run.conclusion || 'failed'}`, 'failed', run.url);
                        showToast(`Deploy ended with status: ${run.conclusion}`, 'error', 6000);
                    }
                }
            } catch (_) {
                // Keep polling quietly
            }
        }, 4000);
    }

    async function publishChanges(customMessage = '') {
        if (state.publishableFiles.length === 0) {
            setDeployPill('Up to date', 'live', state.liveUrl);
            showToast('Already up to date — nothing to publish.', 'info');
            return;
        }

        el.publishBtn.disabled = true;
        el.publishLabel.textContent = 'Pushing…';
        setDeployPill('Pushing…', 'deploying');

        const defaultMsg = state.publishableFiles.length === 1 && state.publishableFiles[0] === 'apps.config.json'
            ? 'Update showcase apps configuration'
            : 'Update showcase projects and screenshots';
        const commitMsg = String(customMessage || '').trim() || defaultMsg;

        try {
            if (state.mode === 'github') {
                const res = await publishToGithub(commitMsg);
                updateHeaderAndCounts();
                showToast(`Pushed ${res.commitHash} — deploying to GitHub Pages…`, 'success', 5000);
                startDeployPolling();
            } else {
                const res = await apiPost('/api/publish', { message: commitMsg });
                if (res.nothingToPublish) {
                    setDeployPill('Up to date', 'live', state.liveUrl);
                    showToast('Already up to date — nothing to publish.', 'info');
                } else {
                    state.publishableFiles = [];
                    updateHeaderAndCounts();
                    showToast(`Pushed ${res.commitHash} — deploying to GitHub Pages…`, 'success', 5000);
                    startDeployPolling();
                }
            }
        } catch (err) {
            setDeployPill('Push failed', 'failed');
            showToast(`Publish failed: ${err.message}`, 'error', 7000);
        } finally {
            el.publishLabel.textContent = 'Publish';
            updateHeaderAndCounts();
        }
    }

    function inferFromDemoUrl() {
        const val = el.demoUrlInput.value.trim();
        const match = /^https?:\/\/[^/]+\.github\.io\/([^/?#]+)/i.exec(val);
        if (!match) return;
        const inferredRepo = match[1];
        if (!el.repoNameInput.value.trim()) el.repoNameInput.value = inferredRepo;
        if (!el.nameInput.value.trim()) el.nameInput.value = formatRepoTitle(inferredRepo);
        updateLivePreview();
    }

    function bindEvents() {
        el.githubAuthForm.addEventListener('submit', e => {
            e.preventDefault();
            connectGithubMode(el.githubTokenInput.value, el.rememberTokenCheckbox.checked);
        });

        el.signOutBtn.addEventListener('click', signOutGithub);

        el.searchInput.addEventListener('input', () => {
            state.searchQuery = el.searchInput.value;
            renderSections();
        });

        el.categoryNav.querySelectorAll('.cat-pill').forEach(pill => {
            pill.addEventListener('click', () => {
                el.categoryNav.querySelectorAll('.cat-pill').forEach(p => p.classList.remove('active'));
                pill.classList.add('active');
                state.activeFilter = pill.dataset.filter;
                renderSections();
            });
        });

        el.toggleHiddenBtn.addEventListener('click', () => {
            el.hiddenDrawer.classList.toggle('hidden');
            if (!el.hiddenDrawer.classList.contains('hidden')) {
                el.hiddenDrawer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        });

        el.closeHiddenBtn.addEventListener('click', () => el.hiddenDrawer.classList.add('hidden'));
        el.addProjectBtn.addEventListener('click', () => openModal(null));
        el.publishBtn.addEventListener('click', () => publishChanges(''));

        el.closeModalBtn.addEventListener('click', closeModal);
        el.cancelModalBtn.addEventListener('click', closeModal);
        el.appModal.addEventListener('click', e => {
            if (e.target === el.appModal) closeModal();
        });

        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && !state.dragState && !el.appModal.classList.contains('hidden')) {
                closeModal();
            }
        });

        el.repoSearchInput.addEventListener('focus', () => {
            renderRepoDropdown();
            el.repoDropdown.classList.remove('hidden');
        });
        el.repoSearchInput.addEventListener('input', () => {
            renderRepoDropdown();
            el.repoDropdown.classList.remove('hidden');
        });
        document.addEventListener('click', e => {
            if (!el.githubPickerGroup.contains(e.target)) {
                el.repoDropdown.classList.add('hidden');
            }
        });

        el.demoUrlInput.addEventListener('blur', inferFromDemoUrl);
        el.demoUrlInput.addEventListener('paste', () => setTimeout(inferFromDemoUrl, 0));
        el.nameInput.addEventListener('input', updateLivePreview);
        el.descInput.addEventListener('input', updateLivePreview);
        el.existingScreenshotSelect.addEventListener('change', () => {
            state.pendingScreenshotDataUrl = null;
            el.screenshotMeta.textContent = el.existingScreenshotSelect.value || 'No image selected';
            updateLivePreview();
        });

        el.categoryControl.querySelectorAll('.seg-btn').forEach(btn => {
            btn.addEventListener('click', () => setModalCategory(btn.dataset.category));
        });

        el.chooseFileBtn.addEventListener('click', () => el.fileInput.click());
        el.fileInput.addEventListener('change', () => {
            if (el.fileInput.files && el.fileInput.files[0]) {
                processImageFile(el.fileInput.files[0]);
            }
        });

        ['dragenter', 'dragover'].forEach(evtName => {
            el.dropzone.addEventListener(evtName, e => {
                e.preventDefault();
                e.stopPropagation();
                el.dropzone.classList.add('dragover');
            });
        });
        ['dragleave', 'drop'].forEach(evtName => {
            el.dropzone.addEventListener(evtName, e => {
                e.preventDefault();
                e.stopPropagation();
                el.dropzone.classList.remove('dragover');
            });
        });
        el.dropzone.addEventListener('drop', e => {
            const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (file) processImageFile(file);
        });

        document.addEventListener('paste', e => {
            if (el.appModal.classList.contains('hidden')) return;
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (const item of items) {
                if (item.type && item.type.startsWith('image/')) {
                    const file = item.getAsFile();
                    if (file) {
                        e.preventDefault();
                        processImageFile(file);
                        return;
                    }
                }
            }
        });

        el.saveLocalBtn.addEventListener('click', () => saveAppFromModal(false));
        el.savePublishBtn.addEventListener('click', () => saveAppFromModal(true));
        el.appForm.addEventListener('submit', e => {
            e.preventDefault();
            saveAppFromModal(false);
        });
    }

    async function init() {
        bindEvents();

        const isLoopback = ['127.0.0.1', 'localhost'].includes(window.location.hostname);
        if (isLoopback) {
            try {
                const data = await apiGet('/api/status');
                if (data.ok) {
                    state.mode = 'local';
                    state.config = data.config;
                    state.existingScreenshots = data.existingScreenshots || [];
                    state.publishableFiles = data.publishableFiles || [];
                    state.liveUrl = data.liveUrl || state.liveUrl;

                    el.githubAuthGate.classList.add('hidden');
                    el.adminWorkspace.classList.remove('hidden');
                    el.topbarControls.classList.remove('hidden');
                    setModePill('local');
                    updateHeaderAndCounts();
                    renderSections();
                    return;
                }
            } catch (_) {
                // Fall through to GitHub mode if local API isn't available
            }
        }

        // Live GitHub Mode
        state.mode = 'github';
        const savedToken = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
        if (savedToken) {
            await connectGithubMode(savedToken, null);
        } else {
            showAuthGate('');
        }
    }

    init();
})();
