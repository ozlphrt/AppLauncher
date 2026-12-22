const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync, execFile } = require('child_process');

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 3050;
const ROOT_DIR = __dirname;
const CONFIG_PATH = path.join(ROOT_DIR, 'apps.config.json');
const SCREENSHOTS_DIR = path.join(ROOT_DIR, 'screenshots');
const LIVE_URL = 'https://ozlphrt.github.io/AppLauncher/';
const LOOPBACK_ORIGIN_RE = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/;
const VALID_CATEGORIES = new Set(['simulations', 'games', 'apps']);
const REPO_NAME_RE = /^[A-Za-z0-9._-]+$/;

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

function readConfig() {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
}

function writeConfig(data) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2) + '\n', 'utf-8');
}

function sendJson(res, statusCode, payload) {
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(payload));
}

function isAllowedOrigin(origin) {
    return typeof origin === 'string' && LOOPBACK_ORIGIN_RE.test(origin);
}

function requireAdminHeader(req, res) {
    if (req.headers['x-applauncher-admin'] !== '1') {
        sendJson(res, 403, { error: 'Forbidden: missing admin header or invalid origin' });
        return false;
    }
    if (req.headers.origin && !isAllowedOrigin(req.headers.origin)) {
        sendJson(res, 403, { error: 'Forbidden: missing admin header or invalid origin' });
        return false;
    }
    return true;
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let tooLarge = false;

        req.on('data', chunk => {
            total += chunk.length;
            if (total > maxBytes) {
                tooLarge = true;
                chunks.length = 0;
                const err = new Error('Request payload too large');
                err.statusCode = 413;
                reject(err);
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });

        req.on('end', () => {
            if (tooLarge) return;
            try {
                const raw = Buffer.concat(chunks).toString('utf-8');
                resolve(raw ? JSON.parse(raw) : {});
            } catch (e) {
                const err = new Error('Invalid JSON payload');
                err.statusCode = 400;
                reject(err);
            }
        });

        req.on('error', err => {
            if (!tooLarge) reject(err);
        });
    });
}

function sanitizeBaseName(name, fallback) {
    const cleaned = String(name || '')
        .replace(/\.[^.]+$/, '')
        .replace(/[^A-Za-z0-9._ -]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    return cleaned || fallback;
}

function listExistingScreenshots() {
    if (!fs.existsSync(SCREENSHOTS_DIR)) return [];
    return fs.readdirSync(SCREENSHOTS_DIR, { withFileTypes: true })
        .filter(d => d.isFile() && /\.(png|jpe?g|webp|gif)$/i.test(d.name))
        .map(d => `screenshots/${d.name}`)
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

function saveScreenshotBuffer(filename, buffer) {
    if (!fs.existsSync(SCREENSHOTS_DIR)) {
        fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    }
    const safeName = path.basename(String(filename || ''));
    if (!safeName || safeName === '.' || safeName === '..') {
        throw new Error('Invalid screenshot filename');
    }

    const targetPath = path.resolve(SCREENSHOTS_DIR, safeName);
    if (!targetPath.startsWith(path.resolve(SCREENSHOTS_DIR) + path.sep)) {
        throw new Error('Screenshot path escapes screenshots directory');
    }

    // Ensure exact NTFS casing on case-insensitive Windows filesystem
    const entries = fs.readdirSync(SCREENSHOTS_DIR);
    for (const entry of entries) {
        if (entry.toLowerCase() === safeName.toLowerCase() && entry !== safeName) {
            fs.unlinkSync(path.join(SCREENSHOTS_DIR, entry));
        }
    }

    fs.writeFileSync(targetPath, buffer);
    return `screenshots/${safeName}`;
}

function unquoteGitPath(rawPath) {
    let p = rawPath.trim();
    if (p.startsWith('"') && p.endsWith('"')) {
        p = p.slice(1, -1)
            .replace(/\\"/g, '"')
            .replace(/\\\\/g, '\\')
            .replace(/\\t/g, '\t')
            .replace(/\\n/g, '\n');
    }
    return p.replace(/\\/g, '/');
}

function getReferencedScreenshots(config) {
    const refs = new Set();
    const overrides = config.overrides || {};
    for (const [repoName, ov] of Object.entries(overrides)) {
        if (ov && typeof ov.screenshot === 'string' && ov.screenshot.trim()) {
            refs.add(ov.screenshot.trim().replace(/\\/g, '/'));
        } else {
            refs.add(`screenshots/${repoName}.png`);
        }
    }
    for (const repoName of (config.pinnedApps || [])) {
        if (!overrides[repoName] || !overrides[repoName].screenshot) {
            refs.add(`screenshots/${repoName}.png`);
        }
    }
    return refs;
}

function getPublishableFiles(config) {
    try {
        const output = execFileSync('git', ['status', '--porcelain', '-uall'], {
            cwd: ROOT_DIR,
            encoding: 'utf-8'
        });
        const refs = getReferencedScreenshots(config);
        const filesSet = new Set();
        const allDirty = [];

        const lines = output.split(/\r?\n/).filter(Boolean);
        for (const line of lines) {
            if (line.length < 4) continue;
            const status = line.slice(0, 2);
            let rawPath = line.slice(3);
            if (rawPath.includes(' -> ')) {
                const parts = rawPath.split(' -> ');
                const oldPath = unquoteGitPath(parts[0]);
                const newPath = unquoteGitPath(parts[1]);
                allDirty.push(newPath);
                if (oldPath === 'apps.config.json' || newPath === 'apps.config.json') {
                    filesSet.add('apps.config.json');
                }
                if (oldPath.startsWith('screenshots/')) filesSet.add(oldPath);
                if (newPath.startsWith('screenshots/')) filesSet.add(newPath);
                continue;
            }

            const relPath = unquoteGitPath(rawPath);
            allDirty.push(relPath);

            if (relPath === 'apps.config.json') {
                filesSet.add('apps.config.json');
            } else if (relPath.startsWith('screenshots/')) {
                if (status === '??') {
                    // Only auto-stage untracked screenshots that are actually referenced in config
                    if (refs.has(relPath)) {
                        filesSet.add(relPath);
                    }
                } else {
                    filesSet.add(relPath);
                }
            }
        }

        return {
            files: Array.from(filesSet).sort(),
            allDirty: allDirty.sort()
        };
    } catch (err) {
        return { files: [], allDirty: [], gitError: err.message };
    }
}

function formatGitError(err) {
    const stderr = err.stderr ? String(err.stderr).trim() : '';
    const stdout = err.stdout ? String(err.stdout).trim() : '';
    return stderr || stdout || err.message || 'Unknown git error';
}

function fetchGithubRepos(username) {
    const apiPath = `users/${encodeURIComponent(username)}/repos?sort=updated&per_page=100`;
    return new Promise((resolve, reject) => {
        execFile('gh', ['api', apiPath], { cwd: ROOT_DIR, maxBuffer: 5 * 1024 * 1024 }, async (err, stdout) => {
            if (!err && stdout) {
                try {
                    const data = JSON.parse(stdout);
                    if (Array.isArray(data)) {
                        resolve(data);
                        return;
                    }
                } catch (_) {
                    // Fall through to unauthenticated fetch
                }
            }
            try {
                const resp = await fetch(`https://api.github.com/${apiPath}`, {
                    headers: { 'User-Agent': 'AppLauncher-Admin' }
                });
                if (!resp.ok) {
                    reject(new Error(`GitHub API returned HTTP ${resp.status}`));
                    return;
                }
                const data = await resp.json();
                if (!Array.isArray(data)) {
                    reject(new Error('Unexpected GitHub API response format'));
                    return;
                }
                resolve(data);
            } catch (fetchErr) {
                reject(fetchErr);
            }
        });
    });
}

const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-AppLauncher-Admin');

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
    }

    const reqUrl = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
    let pathname;
    try {
        pathname = decodeURIComponent(reqUrl.pathname);
    } catch (_) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
    }

    // GET /api/status
    if (req.method === 'GET' && pathname === '/api/status') {
        try {
            const config = readConfig();
            const existingScreenshots = listExistingScreenshots();
            const pub = getPublishableFiles(config);
            sendJson(res, 200, {
                ok: true,
                host: HOST,
                port: PORT,
                config,
                existingScreenshots,
                publishableFiles: pub.files,
                allDirty: pub.allDirty,
                liveUrl: LIVE_URL
            });
        } catch (err) {
            sendJson(res, 500, { ok: false, error: err.message });
        }
        return;
    }

    // GET /api/github-repos
    if (req.method === 'GET' && pathname === '/api/github-repos') {
        try {
            const config = readConfig();
            const username = config.githubUsername || 'ozlphrt';
            const rawRepos = await fetchGithubRepos(username);
            const repos = rawRepos.map(r => ({
                name: r.name,
                description: r.description || '',
                homepage: r.homepage || '',
                has_pages: Boolean(r.has_pages),
                private: Boolean(r.private),
                updated_at: r.updated_at || '',
                defaultDemoUrl: r.homepage || `https://${username}.github.io/${r.name}/`
            }));
            sendJson(res, 200, { ok: true, repos });
        } catch (err) {
            sendJson(res, 502, { ok: false, error: err.message });
        }
        return;
    }

    // GET /api/deploy-status
    if (req.method === 'GET' && pathname === '/api/deploy-status') {
        execFile(
            'gh',
            ['run', 'list', '-L', '1', '--json', 'databaseId,status,conclusion,url,createdAt,displayTitle'],
            { cwd: ROOT_DIR, maxBuffer: 1024 * 1024 },
            (err, stdout) => {
                if (err) {
                    sendJson(res, 200, { ok: false, error: err.message });
                    return;
                }
                try {
                    const parsed = JSON.parse(stdout);
                    sendJson(res, 200, { ok: true, run: Array.isArray(parsed) ? (parsed[0] || null) : null });
                } catch (parseErr) {
                    sendJson(res, 200, { ok: false, error: parseErr.message });
                }
            }
        );
        return;
    }

    // All POST /api/* endpoints require CSRF admin header & loopback origin check
    if (req.method === 'POST' && pathname.startsWith('/api/')) {
        if (!requireAdminHeader(req, res)) return;
    }

    // POST /api/save-app
    if (req.method === 'POST' && pathname === '/api/save-app') {
        try {
            const payload = await readJsonBody(req, 15 * 1024 * 1024);
            const repoName = String(payload.repoName || '').trim();
            const originalRepoName = payload.originalRepoName ? String(payload.originalRepoName).trim() : '';
            const category = String(payload.category || '').trim().toLowerCase();
            const name = String(payload.name || '').trim();
            const demoUrl = String(payload.demoUrl || '').trim();
            const description = String(payload.description || '').trim();

            if (!repoName || !REPO_NAME_RE.test(repoName)) {
                sendJson(res, 400, { error: 'Invalid repo key. Use letters, numbers, dots, underscores, or hyphens.' });
                return;
            }
            if (!VALID_CATEGORIES.has(category)) {
                sendJson(res, 400, { error: 'Invalid category. Choose simulations, games, or apps.' });
                return;
            }

            const config = readConfig();
            if (!Array.isArray(config.pinnedApps)) config.pinnedApps = [];
            if (!Array.isArray(config.hiddenApps)) config.hiddenApps = [];
            if (!config.overrides || typeof config.overrides !== 'object') config.overrides = {};

            const username = config.githubUsername || 'ozlphrt';
            let finalScreenshot = '';

            if (payload.screenshotDataUrl) {
                const match = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(String(payload.screenshotDataUrl));
                if (!match) {
                    sendJson(res, 400, { error: 'Invalid image data URL. Only PNG, JPEG, and WebP are supported.' });
                    return;
                }
                const mimeSub = match[1];
                const ext = mimeSub === 'jpeg' ? 'jpg' : mimeSub;
                const buffer = Buffer.from(match[2], 'base64');
                const baseName = sanitizeBaseName(payload.screenshotFilename, repoName);
                finalScreenshot = saveScreenshotBuffer(`${baseName}.${ext}`, buffer);
            } else if (typeof payload.screenshot === 'string' && payload.screenshot.trim().startsWith('screenshots/')) {
                const cleanShot = `screenshots/${path.basename(payload.screenshot.trim().replace(/\\/g, '/'))}`;
                finalScreenshot = cleanShot;
            } else if (config.overrides[repoName] && config.overrides[repoName].screenshot) {
                finalScreenshot = config.overrides[repoName].screenshot;
            } else if (originalRepoName && config.overrides[originalRepoName] && config.overrides[originalRepoName].screenshot) {
                finalScreenshot = config.overrides[originalRepoName].screenshot;
            } else {
                finalScreenshot = `screenshots/${repoName}.png`;
            }

            if (originalRepoName && originalRepoName !== repoName) {
                const idx = config.pinnedApps.indexOf(originalRepoName);
                if (idx !== -1) {
                    config.pinnedApps[idx] = repoName;
                }
                if (config.overrides[originalRepoName]) {
                    delete config.overrides[originalRepoName];
                }
                config.hiddenApps = config.hiddenApps.filter(n => n !== originalRepoName);
                // Remove any duplicate if repoName was already pinned
                const seen = new Set();
                config.pinnedApps = config.pinnedApps.filter(n => {
                    if (seen.has(n)) return false;
                    seen.add(n);
                    return true;
                });
            }

            config.hiddenApps = config.hiddenApps.filter(n => n !== repoName);
            if (!config.pinnedApps.includes(repoName)) {
                config.pinnedApps.push(repoName);
            }

            config.overrides[repoName] = {
                name: name || repoName,
                category,
                demoUrl: demoUrl || `https://${username}.github.io/${repoName}/`,
                description,
                screenshot: finalScreenshot
            };

            writeConfig(config);
            const pub = getPublishableFiles(config);
            sendJson(res, 200, {
                success: true,
                repoName,
                config,
                existingScreenshots: listExistingScreenshots(),
                publishableFiles: pub.files
            });
        } catch (err) {
            sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
    }

    // POST /api/publish
    if (req.method === 'POST' && pathname === '/api/publish') {
        try {
            const payload = await readJsonBody(req);
            const config = readConfig();
            const pub = getPublishableFiles(config);

            if (pub.files.length === 0) {
                sendJson(res, 200, {
                    success: true,
                    nothingToPublish: true,
                    message: 'Already up to date'
                });
                return;
            }

            const defaultMsg = pub.files.length === 1 && pub.files[0] === 'apps.config.json'
                ? 'Update showcase apps configuration'
                : 'Update showcase projects and screenshots';
            const commitMsg = String(payload.message || '').trim() || defaultMsg;

            execFileSync('git', ['add', '--', ...pub.files], { cwd: ROOT_DIR, encoding: 'utf-8' });
            execFileSync('git', ['commit', '-m', commitMsg], { cwd: ROOT_DIR, encoding: 'utf-8' });
            execFileSync('git', ['push'], { cwd: ROOT_DIR, encoding: 'utf-8' });
            const commitHash = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT_DIR, encoding: 'utf-8' }).trim();

            sendJson(res, 200, {
                success: true,
                commitHash,
                filesCommitted: pub.files,
                message: commitMsg,
                liveUrl: LIVE_URL
            });
        } catch (err) {
            sendJson(res, 500, { error: formatGitError(err) });
        }
        return;
    }

    // API: Set app status (keep or remove)
    if (req.method === 'POST' && pathname === '/api/set-status') {
        try {
            const { repoName, action } = await readJsonBody(req);
            const config = readConfig();
            if (!config.pinnedApps) config.pinnedApps = [];
            if (!config.hiddenApps) config.hiddenApps = [];

            if (action === 'remove') {
                config.pinnedApps = config.pinnedApps.filter(n => n !== repoName);
                if (!config.hiddenApps.includes(repoName)) {
                    config.hiddenApps.push(repoName);
                }
            } else if (action === 'keep') {
                config.hiddenApps = config.hiddenApps.filter(n => n !== repoName);
                if (!config.pinnedApps.includes(repoName)) {
                    config.pinnedApps.push(repoName);
                }
            }

            writeConfig(config);
            sendJson(res, 200, {
                success: true,
                repoName,
                action,
                config,
                publishableFiles: getPublishableFiles(config).files
            });
        } catch (err) {
            sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
    }

    // API: Reorder apps (optionally moving an app to a different category atomically)
    if (req.method === 'POST' && pathname === '/api/reorder-apps') {
        try {
            const { pinnedApps, categoryUpdate } = await readJsonBody(req);
            if (!Array.isArray(pinnedApps)) {
                sendJson(res, 400, { error: 'pinnedApps must be an array' });
                return;
            }
            const config = readConfig();
            config.pinnedApps = pinnedApps;

            if (categoryUpdate && typeof categoryUpdate === 'object') {
                const { repoName, category } = categoryUpdate;
                if (!repoName || !VALID_CATEGORIES.has(category)) {
                    sendJson(res, 400, { error: 'Invalid categoryUpdate payload' });
                    return;
                }
                if (!config.overrides || typeof config.overrides !== 'object') {
                    config.overrides = {};
                }
                if (!config.overrides[repoName] || typeof config.overrides[repoName] !== 'object') {
                    config.overrides[repoName] = {};
                }
                config.overrides[repoName].category = category;
            }

            writeConfig(config);
            sendJson(res, 200, {
                success: true,
                pinnedApps: config.pinnedApps,
                config,
                publishableFiles: getPublishableFiles(config).files
            });
        } catch (err) {
            sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
    }

    // API: Set app category
    if (req.method === 'POST' && pathname === '/api/set-category') {
        try {
            const { repoName, category } = await readJsonBody(req);
            if (!repoName || !VALID_CATEGORIES.has(category)) {
                sendJson(res, 400, { error: 'repoName and valid category are required' });
                return;
            }
            const config = readConfig();
            if (!config.overrides) config.overrides = {};
            if (!config.overrides[repoName]) config.overrides[repoName] = {};
            config.overrides[repoName].category = category;
            writeConfig(config);
            sendJson(res, 200, {
                success: true,
                repoName,
                category,
                config,
                publishableFiles: getPublishableFiles(config).files
            });
        } catch (err) {
            sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
    }

    // API: Hide app
    if (req.method === 'POST' && pathname === '/api/hide-app') {
        try {
            const { repoName } = await readJsonBody(req);
            if (!repoName) {
                sendJson(res, 400, { error: 'repoName is required' });
                return;
            }
            const config = readConfig();
            config.pinnedApps = (config.pinnedApps || []).filter(n => n !== repoName);
            if (!config.hiddenApps) config.hiddenApps = [];
            if (!config.hiddenApps.includes(repoName)) {
                config.hiddenApps.push(repoName);
            }
            writeConfig(config);
            sendJson(res, 200, {
                success: true,
                repoName,
                config,
                publishableFiles: getPublishableFiles(config).files
            });
        } catch (err) {
            sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
    }

    // API: Restore app
    if (req.method === 'POST' && pathname === '/api/unhide-app') {
        try {
            const { repoName } = await readJsonBody(req);
            if (!repoName) {
                sendJson(res, 400, { error: 'repoName is required' });
                return;
            }
            const config = readConfig();
            config.hiddenApps = (config.hiddenApps || []).filter(n => n !== repoName);
            if (!config.pinnedApps) config.pinnedApps = [];
            if (!config.pinnedApps.includes(repoName)) {
                config.pinnedApps.push(repoName);
            }
            writeConfig(config);
            sendJson(res, 200, {
                success: true,
                repoName,
                config,
                publishableFiles: getPublishableFiles(config).files
            });
        } catch (err) {
            sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
    }

    // API: Save entire config
    if (req.method === 'POST' && pathname === '/api/save-config') {
        try {
            const updatedConfig = await readJsonBody(req);
            writeConfig(updatedConfig);
            sendJson(res, 200, {
                success: true,
                config: updatedConfig,
                publishableFiles: getPublishableFiles(updatedConfig).files
            });
        } catch (err) {
            sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
    }

    // Static File Serving
    let relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    if (pathname === '/admin' || pathname === '/admin/') {
        relativePath = 'admin.html';
    }

    const filePath = path.resolve(ROOT_DIR, relativePath);
    if (!filePath.startsWith(path.resolve(ROOT_DIR) + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
    }

    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.writeHead(200, { 'Content-Type': contentType });
        fs.createReadStream(filePath).pipe(res);
    });
});

server.listen(PORT, HOST, () => {
    console.log(`AppLauncher running at http://${HOST}:${PORT}/ (Admin: http://${HOST}:${PORT}/admin)`);
});
