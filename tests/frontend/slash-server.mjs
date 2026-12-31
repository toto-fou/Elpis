// SPDX-License-Identifier: MIT
// tests/frontend/slash-server.mjs — fake server of slash-verify.mjs (composer "/" menu), and of the routes its commands call:
//   PERF_PORT=8944 node tests/frontend/slash-server.mjs
// Every request that changes something is kept: `/__log` gives them, `/__reset` empties them. The chat "c1" exists (some commands
// need an open chat); "c9" is the one created by the first message of a new chat. `/__unload` takes the model out of the engine: the
// next message loads it, and its reply lasts 4 s. `/__lock` sets the network of the sandbox for the account, or leaves it free again.
import http from 'http';
import fs from 'fs';
import path from 'path';
import * as bac from './aides-bac.mjs';
import { appliquerEntrees } from './lib/entrees.mjs';

const ROOT = decodeURIComponent(new URL('../../apps/frontend', import.meta.url).pathname);
const PORT = Number(process.env.PERF_PORT || 8944);
const MIME = {
    '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.json': 'application/json',
};

const NOW = 1755300000;
const SKILLS = [
    { name: 'creation-de-skill', description: 'Créer un skill pas à pas', domain: 'meta', tags: [] },
    { name: 'revue-de-code', description: 'Relire un diff', domain: 'dev', tags: ['git'] },
    { name: 'redaction', description: 'Rédiger une note', domain: 'doc', tags: [] },
];
const PROMPTS = [
    { id: 1, user_id: 1, title: 'Résumé de réunion', created_at: NOW,
      content: 'Fais un résumé structuré de la réunion : décisions, points ouverts, prochaines actions.' },
    { id: 2, user_id: 1, title: 'Analyse de logs', created_at: NOW,
      content: 'Cherche les erreurs récurrentes dans ces journaux et classe-les par fréquence.' },
];
const SHARED = [
    { id: 7, title: 'Checklist de mise en production', created_at: NOW, from_username: 'bob',
      content: 'Vérifie la sauvegarde, les migrations, le rollback et la fenêtre de maintenance.' },
];
const SECRETS = ['grafana', 'jira', 'wiki'].map((name, i) => ({
    id: i + 1, name, kind: 'web-login', owner: 'user', scope: { origins: [`https://${name}.lan`] }, username: 'alice',
    state: 'active', version: 1, meta: {}, key_current: true, use_count: 0, last_used_at: null, rotated_at: null,
    policy: { subagents: true, routines: false, confirm_first_use: false, tls: 'strict' }, created_at: NOW, updated_at: NOW,
}));
const NETWORKS = [
    bac.profil('isolated', 'Isolé total', 'none'),
    bac.profil('work', 'Sites de travail', 'allowlist_ip', { domains: ['pypi.org', 'github.com'], ports: [443] }),
    bac.profil('web', 'Navigation', 'bridge', { block_lan: true, block_host: true }),
];
const task = (id, chat, label) => ({
    id, chat_id: chat, chat_title: chat === 'c1' ? 'Conversation de test' : 'Serveur', label, command: label, state: 'running',
    wake_on: ['exit'], wake: true, pid: 41, exit_code: null, signal: null, created_at: NOW, started_at: NOW, ended_at: null,
    last_line: '', log: `.bg/job-${id}.log`, pending_events: 0,
});
const CHAT = {
    id: 'c1', title: 'Conversation de test', updated_at: NOW, archived: false, tools: [], todos: [],
    messages: [{ role: 'user', content: 'bonjour' }, { role: 'assistant', content: 'Bonjour, que puis-je faire ?' }],
};
const SETTINGS = {
    memory_enabled: true, agents_enabled: false, hide_thinking: false, enable_mcp: true, enable_editor: false,
    enable_preview: false, enable_model_selector: true, compression_enabled: false, assistant_name: 'Elpis', skin: '',
    custom_agents: [], mcp_servers: [],
};

let log, plans, attached, tasks, isLoaded, network, isLocked;
function reset() {
    log = [];
    isLoaded = true;
    network = 'isolated';
    isLocked = false;
    plans = { c1: false, c9: false };
    attached = [];
    tasks = [task('j-00000001', 'c1', 'pytest'), task('j-00000002', 'c1', 'build'), task('j-00000003', 'c2', 'serveur')];
}
reset();

function applyIncludes(html) {
    for (let i = 0; i < 8 && /<!--\s*@include\s/.test(html); i++)
        html = html.replace(/<!--\s*@include\s+(\S+)\s*-->/g, (_m, rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    return appliquerEntrees(html);
}

/** Answers of the routes that change something. */
function write(url, body) {
    if (url.endsWith('/plan-mode')) {
        const id = url.split('/').at(-2);
        plans[id] = body.plan_mode;
        return { ok: true, plan_mode: plans[id] };
    }
    if (url.endsWith('/secrets')) {
        attached = body.ids;
        return { secrets: SECRETS.filter((s) => attached.includes(s.id)) };
    }
    if (url === '/api/jobs/stop') {
        const stopped = tasks.filter((j) => (body.ids ? body.ids.includes(j.id) : j.chat_id === body.chat_id)).map((j) => j.id);
        tasks = tasks.filter((j) => !stopped.includes(j.id));
        return { ok: true, stopped, not_found: [] };
    }
    if (url === '/api/sandbox/me') {
        network = body.network_profile_id;
        return { ...bac.choix(), network_profile_id: network };
    }
    if (url === '/api/saved/chats/new') {
        plans.c9 = !!body.plan_mode;
        return { id: 'c9' };
    }
    if (url.endsWith('/compress')) return { ok: true, compressed: true, summary: 'résumé', tokens_after: 100, round: 1 };
    return { ok: true };
}

const zero = { exists: false, limit: 1375, chars: 0, n_entries: 0, entries: [], entry_ids: [] };
const READS = {
    '/api/skills': () => ({ skills: SKILLS, count: SKILLS.length }),
    '/api/prompts': () => ({ items: PROMPTS }),
    '/api/prompts/shared': () => ({ items: SHARED }),
    '/api/secrets': () => ({ secrets: SECRETS }),
    '/api/chats/c1/secrets': () => ({ secrets: SECRETS.filter((s) => attached.includes(s.id)) }),
    '/api/saved/chats': () => ({ items: [{ id: 'c1', title: CHAT.title, updated_at: NOW }] }),
    '/api/saved/chats/c1': () => ({ ...CHAT, plan_mode: plans.c1, secrets: attached }),
    '/api/chat/c1/compression-state': () => ({ rounds: 0, max: 2 }),
    '/api/settings': () => SETTINGS,
    '/api/memory/state': () => ({ username: 'alice', user_md: zero, memory_md: zero, scopes: [] }),
    '/api/usage/me': () => ({
        days: 30, since: NOW, chats: { active: 1, archived: 0, total: 1 }, messages: { sent: 2, received: 2 },
        tokens: { input: 10, output: 5, total: 15, estimated: false, split_available: false, by_source: [] },
        routines: { runs: 0, ok: 0, error: 0, input_tokens: 0, output_tokens: 0, avg_duration_ms: 0 },
    }),
    '/api/public-config': () => ({ app_info: { name: 'Elpis' }, features: { agents: true } }),
    '/api/me-lite': () => ({ logged_in: true, id: 1, username: 'alice', is_admin: false, role: 'user', avatar: null }),
    '/api/llm/models': () => ({
        models: ['m1'], models_with_status: [{ id: 'm1', status: isLoaded ? 'loaded' : 'unloaded' }], server_reachable: true, status: 'ok',
    }),
    // As the core: the levels come from the engine, for a loaded model only.
    '/api/llm/models/m1/effective-params': (query) => (query.get('degraded')
        ? { model_id: 'm1', degraded: true, supports_reasoning_effort: null, reasoning_effort_values: [] }
        : { model_id: 'm1', supports_thinking: true, supports_reasoning_effort: true, reasoning_effort_values: ['low', 'high'] }),
    '/api/mcp/categories': () => ({ categories: [] }),
    '/api/sandbox/me': () => bac.moi(undefined, { network_profiles: NETWORKS, network_profile_id: network, network_profile_locked: isLocked }),
    '/api/notifications/unread-count': () => ({ count: 0 }),
    '/api/notifications': () => ({ items: [], unread: 0 }),
    '/__log': () => ({ items: log }),
    '/__reset': () => (reset(), { ok: true }),
    '/__unload': () => ((isLoaded = false), { ok: true }),
    '/__lock': () => ((isLocked = !isLocked), { ok: true }),
};

function json(res, value) {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(value));
}

function answer(req, res, url, query, body) {
    if (url === '/api/system-events') {
        res.setHeader('content-type', 'text/event-stream');
        res.write(': ping\n\n');
        return;
    }
    // The model: a turn done in plan mode switches the mode off, as the real server does.
    if (url === '/api/chat-saved-stream3') {
        log.push({ method: 'POST', url, body });
        const id = body.chat_id || 'c1';
        const done = plans[id] ? { plan_mode_done: true } : {};
        plans[id] = false;
        res.setHeader('content-type', 'application/x-ndjson');
        const send = (event) => res.write(JSON.stringify(event) + '\n');
        const reply = (ms) => {
            send({ type: 'content_token', token: 'ok' });
            setTimeout(() => res.end(JSON.stringify({ type: 'final', content: 'ok', chat_id: id, ...done }) + '\n'), ms);
        };
        if (isLoaded) return reply(0);
        send({ type: 'queue_status', kind: 'loading', model: 'm1', stage: '', stages: [] });
        setTimeout(() => {
            isLoaded = true;
            send({ type: 'queue_cleared' });
            reply(4000);
        }, 1200);
        return;
    }
    if (url === '/api/jobs') {
        const chat = query.get('chat_id');
        return json(res, {
            jobs: chat ? tasks.filter((j) => j.chat_id === chat) : tasks, active_total: tasks.length, wake_queue: [],
            wake_running: [], wake_disabled: false, max_per_chat: 3, max_per_user: 5,
        });
    }
    if (url.startsWith('/api/') && req.method !== 'GET') {
        log.push({ method: req.method, url, body });
        // A restart takes the time of a real one.
        return void setTimeout(() => json(res, write(url, body)), url.endsWith('/restart') ? 1200 : 0);
    }
    if (READS[url]) return json(res, READS[url](query));
    if (url.startsWith('/api/')) return json(res, {});
    if (url === '/') {
        res.setHeader('content-type', 'text/html');
        return res.end(applyIncludes(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')));
    }
    const file = path.join(ROOT, url.replace(/^\/(static\/)?/, ''));
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', MIME[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
}

http.createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => answer(req, res, pathname, searchParams, raw.startsWith('{') ? JSON.parse(raw) : {}));
}).listen(PORT, '127.0.0.1', () => console.log(`slash-server on http://127.0.0.1:${PORT}`));
