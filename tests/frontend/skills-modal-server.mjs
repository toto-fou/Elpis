// SPDX-License-Identifier: MIT
// Harnais route-mock pour VÉRIFIER l'onglet Skills de la modal Paramètres
// (déménagement 2026-07-18 de l'ex-page pleine), sans backend.
// Lancement : PERF_PORT=8918 node tests/frontend/skills-modal-server.mjs
//
// - GET /api/skills?scope=... : inventaire par portée (user/global/learned).
// - GET /api/skills/{name}    : détail avec corps markdown.
// - POST /api/chat-saved-stream3 : mini-flux NDJSON (flux « Assistant » :
//   lancerAssistantForm ferme la modal, ouvre un chat neuf et envoie le
//   cadrage — le mock répond un tour trivial).
import http from 'http';
import fs from 'fs';
import path from 'path';
import { appliquerEntrees } from './lib/entrees.mjs';

const ROOT = decodeURIComponent(new URL('../../apps/frontend', import.meta.url).pathname);
const PORT = Number(process.env.PERF_PORT || 8918);
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
               '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
               '.ttf': 'font/ttf', '.json': 'application/json' };

const SKILLS = {
    user: [{ id: 'deploy-widget', name: 'deploy-widget', description: 'déploiement du widget',
             domain: 'ops', tags: ['deploy'], source: 'user', depth: 0, parent_id: null,
             is_folder: true, files: [] }],
    global: [{ id: 'search-docs', name: 'search-docs', description: 'chercher dans la doc',
               domain: '', tags: [], source: 'global', depth: 0, parent_id: null,
               is_folder: false, files: [] }],
    learned: [],
};
const DETAILS = {
    'deploy-widget': { id: 'deploy-widget', name: 'deploy-widget', description: 'déploiement du widget',
                       domain: 'ops', tags: ['deploy'], source: 'user', depth: 0, parent_id: null,
                       is_folder: true, files: [], body: '# Déploiement\n\n1. build\n2. ship\n' },
    'search-docs': { id: 'search-docs', name: 'search-docs', description: 'chercher dans la doc',
                     domain: '', tags: [], source: 'global', depth: 0, parent_id: null,
                     is_folder: false, files: [], body: '# Recherche\n\nUtiliser la FTS.\n' },
};


// Résumé de skill complété selon le contrat C2 (champs que le faux serveur n'énumère pas).
const COMPLET = (s) => ({ path: null, body_preview: '', origin: '', body_length: 0, skill_dir: null, license: '',
                          compatibility: '', metadata: {}, allowed_tools: '', ...s });

function applyIncludes(html) {
    for (let i = 0; i < 8; i++) {
        let changed = false;
        html = html.replace(/<!--\s*@include\s+(\S+)\s*-->/g, (m, rel) => {
            changed = true;
            try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
            catch (e) { return `<!-- include manquant: ${rel} -->`; }
        });
        if (!changed) break;
    }
    return appliquerEntrees(html);
}
function json(res, obj, status = 200) {
    res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    const q = new URLSearchParams(req.url.split('?')[1] || '');
    try {
        if (url === '/api/settings') return json(res, { enable_mcp: true, enable_editor: false, skin: '' });
        if (url === '/api/skills' && req.method === 'GET') {
            const sc = q.get('scope');
            if (sc) return json(res, { skills: (SKILLS[sc] || []).map(COMPLET), count: (SKILLS[sc] || []).length });
            const all = [...SKILLS.user, ...SKILLS.global];
            return json(res, { skills: all.map(COMPLET), count: all.length });
        }
        // Corps complet du détail : le front passe par /api/skills/file
        // (id-safe pour les sous-skills) et strippe le frontmatter client-side.
        if (url === '/api/skills/file' && req.method === 'GET') {
            const d = DETAILS[q.get('id') || ''];
            if (!d) return json(res, { detail: 'nf' }, 404);
            return json(res, { id: d.id, path: 'SKILL.md', content: `---\nname: ${d.name}\ndescription: ${d.description}\n---\n\n${d.body}` });
        }
        const mDetail = url.match(/^\/api\/skills\/([^/]+)$/);
        if (mDetail && req.method === 'GET') {
            const d = DETAILS[decodeURIComponent(mDetail[1])];
            return d ? json(res, COMPLET(d)) : json(res, { detail: 'nf' }, 404);
        }
        if (url === '/api/chat-saved-stream3' && req.method === 'POST') {
            req.on('data', () => {});
            req.on('end', () => {
                res.statusCode = 200;
                res.setHeader('content-type', 'application/x-ndjson');
                res.write(JSON.stringify({ type: 'content_token', text: 'Très bien, commençons l\'entretien.' }) + '\n');
                res.write(JSON.stringify({ type: 'final', cancelled: false, persisted: true, title: 'Skill assistant' }) + '\n');
                res.end();
            });
            return;
        }
        // Forme complète OBLIGATOIRE : le pane mémoire lit user_md.chars etc.
        // sans garde — un {} générique crasherait le rendu Vue (modal fermée).
        if (url === '/api/memory/state') {
            return json(res, { user_md: { chars: 0, limit: 1375, entries: [] },
                               memory_md: { chars: 0, limit: 2200, entries: [] }, scopes: [] });
        }
        if (url === '/api/mcp/categories') {
            return json(res, { ok: true, categories: [
                { name: 'fs', label: 'Fichiers', icon: 'ph-folder', color: 'orange', hidden: false },
                { name: 'skill', label: 'Skills', icon: 'ph-graduation-cap', color: 'violet', hidden: false },
            ] });
        }
        if (url === '/api/public-config') return json(res, { app_info: { name: 'Elpis' }, features: {} });
        if (url === '/api/me-lite') return json(res, { logged_in: true, id: 1, username: 'alice', is_admin: false, role: 'user', avatar: null });
        if (url === '/api/llm/models') return json(res, { models: ['m1'], models_with_status: [{ id: 'm1', status: 'loaded' }], server_reachable: true, status: 'ok' });
        if (url === '/api/saved/chats') return json(res, { items: [] });
        if (url === '/api/notifications/unread-count') return json(res, { count: 0 });
        if (url === '/api/notifications') return json(res, { items: [], unread: 0 });
        if (url === '/api/system-events') {
            res.statusCode = 200; res.setHeader('content-type', 'text/event-stream');
            res.write(': ping\n\n'); const t = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 15000);
            req.on('close', () => clearInterval(t)); return;
        }
        if (url.startsWith('/api/')) return json(res, {});

        if (url === '/' || url === '/index.html') {
            res.setHeader('content-type', 'text/html');
            res.end(applyIncludes(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'))); return;
        }
        const rel = url.startsWith('/static/') ? url.slice(8) : url.slice(1);
        const p = path.join(ROOT, rel);
        if (!p.startsWith(ROOT)) { res.statusCode = 403; res.end(); return; }
        res.setHeader('content-type', MIME[path.extname(p)] || 'application/octet-stream');
        res.end(fs.readFileSync(p));
    } catch (e) { res.statusCode = 404; res.end('nf'); }
}).listen(PORT, '127.0.0.1', () => console.log(`skills-modal-server sur http://127.0.0.1:${PORT}`));
