// SPDX-License-Identifier: MIT
/** tests/frontend/reel/web-preview-reel-verify.mjs — web preview of the editor against the real TS core: an application written for the root of its server works in it, a hostile one reaches nothing of Elpis */
// Recipe: ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=…] node tests/frontend/reel/web-preview-reel-verify.mjs
import { createHash } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import * as sandbox from '../aides-bac.mjs';
import { attendreMontage, Client, contexteConnecte, demarrerCoreReel, lancerNavigateur, verifications } from '../lib/core-reel.mjs';

const v = verifications('web-preview-reel');
const listen = async (server) => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); return server.address().port; };

/** Tool host: only the tunnel to the servers of the sandbox. */
const toolHost = http.createServer((_q, r) => r.writeHead(404).end()).on('connect', (q, socket) => {
    const up = net.connect(Number(q.url.split(':')[1]), '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); socket.pipe(up).pipe(socket); });
    up.on('error', () => socket.end('HTTP/1.1 502 Refused\r\nContent-Length: 0\r\n\r\n'));
    socket.on('error', () => up.destroy()).on('close', () => up.destroy());
});

/** Every address is written from the root of the server, or with its own name. */
const CLIENT = `
import lib from "lib";
const R = {};
const step = async (name, f) => { try { R[name] = await f(); } catch (e) { R[name] = String(e); } };
const heard = (o, ...events) => new Promise((done) => { for (const e of events) o["on" + e] = (m) => done(m.data ?? e); });
await step("import map", () => lib);
await step("style", () => getComputedStyle(document.body).color);
await step("fetch", async () => (await (await fetch("/api", { method: "PUT", headers: { "x-own": "1" }, body: "a" })).text()));
await step("own name", async () => (await (await fetch("http://localhost:PORT/api")).text()));
await step("events", () => heard(new EventSource("/events"), "message", "error"));
await step("socket", () => heard(new WebSocket("ws://localhost:PORT/ws"), "message", "error"));
await step("image", () => { const i = new Image(); i.src = "/dot.svg"; return heard(i, "load", "error"); });
await step("worker", () => heard(new Worker("/worker.js"), "message", "error"));
await step("module worker", () => heard(new Worker("/worker.js", { type: "module" }), "message", "error"));
await step("storage", () => { localStorage.seen = Number(localStorage.seen ?? 0) + 1; return localStorage.seen; });
await step("cookie", () => { document.cookie = "theme=dark"; return document.cookie; });
await step("route", () => { history.pushState(null, "", "/deep/page?q=1"); return location.pathname + location.search; });
await step("frame", () => { const f = document.createElement("iframe"); f.src = "/widget"; const said = heard(window, "message"); document.body.append(f); return said; });
history.replaceState(null, "", "/");
document.querySelector("#result").textContent = JSON.stringify(R);
`;
const EXPECTED = {
    'import map': 'lib', style: 'rgb(1, 2, 3)', fetch: 'PUT 1', 'own name': 'GET -', events: 'event', socket: 'ok', image: 'load',
    worker: 'worker', 'module worker': 'worker', storage: '1', cookie: 'theme=dark', route: '/deep/page?q=1', frame: 'widget /widget',
};
const seen = [];
const app = http.createServer((q, r) => {
    seen.push({ url: q.url, method: q.method, host: q.headers.host, cookie: q.headers.cookie ?? '' });
    const send = (type, body) => r.writeHead(200, { 'content-type': type, 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'self'" }).end(body);
    const page = (body, head = '') => send('text/html', `<!doctype html><title>${q.url}</title>${head}<body>${body}`);
    const port = String(app.address().port);
    switch (q.url.split('?')[0]) {
        case '/': return page('<p id="result"></p><a id="next" href="/login">next</a><script type="module" src="/client.js"></script>', '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><link rel="stylesheet" href="/style.css"><script type="importmap">{"imports":{"lib":"/lib.js"}}</script>');
        case '/client.js': return send('text/javascript', CLIENT.replaceAll('PORT', port));
        case '/lib.js': return send('text/javascript', 'export default "lib"');
        case '/worker.js': return send('text/javascript', 'fetch("/api").then(() => postMessage("worker"))');
        case '/style.css': return send('text/css', 'body{color:rgb(1,2,3)}');
        case '/dot.svg': return send('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>');
        case '/api': return send('text/plain', `${q.method} ${q.headers['x-own'] ?? '-'}`);
        case '/events': r.writeHead(200, { 'content-type': 'text/event-stream' }); return r.write('data: event\n\n');
        case '/widget': return page('<script>parent.postMessage("widget " + location.pathname, "*")</script>');
        case '/old': return page('<table><form method="post" action="/saved"><tr><td><input name="who" value="ada"><button id="save">save</button></td></tr></form></table>'
            + '<a id="docs" href="/docs" target="docs">docs</a><a id="beside" href="/widget?beside" target="beside">beside</a><iframe name="beside"></iframe>'
            + '<button id="away" onclick="location.href=\'http://127.0.0.9:9/\'">away</button><button id="sheet" onclick="location.href=\'/sheet.csv\'">sheet</button>');
        case '/saved': { let body = ''; q.on('data', (c) => { body += c; }).on('end', () => page(`<h1>${body}</h1>`)); return; }
        case '/sheet.csv': return r.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename=sheet.csv' }).end('a,b');
        case '/login':
            if (q.method === 'POST') return r.writeHead(303, { location: '/account', 'set-cookie': 'sid=1; Path=/; HttpOnly' }).end();
            return page('<form method="post"><button id="go">go</button></form>');
        case '/account': return page(`<h1>${q.headers.cookie}</h1><i></i><script>document.querySelector("i").textContent = document.cookie</script>`);
        default: return page(`<h1>${q.url}</h1>`);
    }
}).on('upgrade', (q, s) => {
    const key = createHash('sha1').update(`${q.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    s.on('error', () => {}).write(`HTTP/1.1 101 x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
    s.write(Buffer.from([0x81, 2, 111, 107]));
});

const port = await listen(app);
const core = await demarrerCoreReel({ hotesOutils: { url: `http://127.0.0.1:${await listen(toolHost)}`, token: 'service' } });
const browser = await lancerNavigateur();
try {
    const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user);
    const alice = new Client(core.urlMain);
    await alice.req('POST', '/api/login-lite', core.comptes.user);
    await alice.req('PUT', '/api/settings', { enable_editor: true, enable_preview: true });
    const toElpis = [];
    ctx.on('request', (q) => { const u = new URL(q.url()); if (u.origin === core.urlMain) toElpis.push(`${q.method()} ${u.pathname}`); });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.route('**/api/sandbox/**', (route) => {
        const { pathname } = new URL(route.request().url());
        const answers = {
            '/api/sandbox/tree': sandbox.arbre([{ name: 'a.txt', path: 'a.txt', type: 'file' }]), '/api/sandbox/quota': sandbox.quota({ used_mb: 1, quota_mb: 5120 }), '/api/sandbox/me': sandbox.moi(),
            '/api/sandbox/web-servers': { servers: [{ port, name: 'node' }] },
        };
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(answers[pathname] ?? {}) });
    });
    await page.goto(core.urlMain + '/');
    await attendreMontage(page);
    await page.locator('button[title*="Sandbox"]:visible').first().click();
    await page.locator('.h-9 button:has-text("Web")').first().click();
    await page.locator('[role="group"][aria-label="Source de l\'aperçu"] button:has-text("Serveur")').click();

    // ── An application written for the root of its server ─────────────────
    const inside = (p) => p.frames().find((f) => new URL(f.url(), core.urlMain).pathname.startsWith('/webview/') || f.parentFrame()?.url().includes('/webview?'));
    const textOf = async (p, selector, expected = /./) => {
        for (let i = 0; i < 60; i++) {
            const text = await inside(p)?.evaluate((s) => document.querySelector(s)?.textContent ?? '', selector).catch(() => '');
            if (text && expected.test(text)) return text;
            await p.waitForTimeout(100);
        }
        return '';
    };
    const result = JSON.parse((await textOf(page, '#result')) || '{}');
    for (const [name, expected] of Object.entries(EXPECTED)) v.ok(`application, ${name}`, result[name] === expected, String(result[name]));
    v.ok('the server believes it is on localhost, without any cookie of Elpis', seen.length > 0 && seen.every((s) => s.host === `localhost:${port}` && !s.cookie.includes('session')));
    await inside(page).click('#next');
    await textOf(page, '#go');
    await inside(page).click('#go');
    v.ok('form, redirect and cookies: the server gets them all', /theme=dark; sid=1|sid=1; theme=dark/.test(await textOf(page, 'h1', /sid/)));
    v.ok('the page does not read an HttpOnly cookie', (await textOf(page, 'i')) === 'theme=dark');
    v.ok('nothing was asked of Elpis outside the view', !toElpis.some((u) => /\/(login|account|widget|client\.js|api|events|dot\.svg)$/.test(u) && !u.includes('/webview/')), toElpis.join(' '));

    // ── Its own tab ──────────────────────────────────────────────────────
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.locator('button[aria-label="Ouvrir dans un onglet du navigateur"]:visible, button:has(.ph-arrow-square-out):visible').first().click()]);
    v.ok('a tab opens on the page shown', /sid/.test(await textOf(tab, 'h1', /sid/)));
    const seenCount = () => inside(tab).evaluate('localStorage.seen');
    v.ok('with what the application had stored', (await seenCount()) === '1');
    await tab.reload();
    v.ok('kept when the tab is loaded again, on the same page', /sid/.test(await textOf(tab, 'h1', /sid/)) && (await seenCount()) === '1');
    v.ok('its address names the server and the page, never the id', new URL(tab.url()).search === `?port=${port}&path=%2Faccount`, tab.url());
    v.ok('the tab has no way back to the editor', (await tab.evaluate('window.opener')) === null);

    // ── Older pages ──────────────────────────────────────────────────────
    const open = async (path) => { await tab.goto(`${core.urlMain}/webview?port=${port}&path=${encodeURIComponent(path)}`); await textOf(tab, '#save'); };
    await open('/old');
    await inside(tab).click('#beside');
    const [docs] = await Promise.all([ctx.waitForEvent('page'), inside(tab).click('#docs')]);
    v.ok('a link aimed at a frame of the page goes there, at any other name to a tab', seen.some((s) => s.url === '/widget?beside') && docs.url().endsWith('&path=%2Fdocs'), docs.url());
    await docs.close();
    await inside(tab).click('#save');
    v.ok('a form around the rows of a table is sent whole', (await textOf(tab, 'h1', /who/)) === 'who=ada');
    const isSaid = async (button, notice) => {
        await open('/old');
        await inside(tab).click(button);
        await tab.waitForTimeout(6000);
        return tab.locator(notice).isVisible();
    };
    v.ok('another site is said, and stays said once Chrome has shown its error page', await isSaid('#away', '#outside'));
    v.ok('so is a file to save, with a way back', await isSaid('#sheet', '#missing'));
    await tab.locator('#missing button').click();
    v.ok('which leads to the page left', (await textOf(tab, '#save')) === 'save');

    // ── A hostile page ───────────────────────────────────────────────────
    const { base } = JSON.parse(await tab.evaluate('document.body.dataset.view'));
    const hostile = await inside(tab).evaluate(async (elpis) => {
        const out = { origin: window.origin };
        const attempt = async (name, f) => { try { out[name] = await f(); } catch (e) { out[name] = e.name; } };
        await attempt('parent', () => parent.document.title);
        await attempt('top', () => { top.location.href = `${elpis}/?stolen`; });
        await attempt('storage', () => { const f = document.createElement('iframe'); document.body.append(f); return f.contentWindow.localStorage; });
        // The browser's own fetch, which the script of the page does not adapt in a page written there.
        const code = `Promise.all(["/api/settings","/api/saved/chats"].map((u) => fetch(${JSON.stringify(elpis)} + u, { credentials: "include" }).then((r) => r.text(), () => "refused"))).then((r) => parent.postMessage(r.join(), "*"))`;
        await attempt('api', () => new Promise((done) => {
            const f = document.createElement('iframe');
            f.srcdoc = `<script>${code}</script>`;
            window.addEventListener('message', (m) => { if (m.source === f.contentWindow) done(m.data); });
            document.body.append(f);
        }));
        return out;
    }, core.urlMain);
    v.ok('hostile page: no origin, no parent, no storage of the browser, no reply of the API', JSON.stringify(hostile) === JSON.stringify({ origin: 'null', parent: 'SecurityError', top: 'SecurityError', storage: 'SecurityError', api: 'refused,refused' }), JSON.stringify(hostile));
    seen.length = 0;
    await inside(tab).evaluate('history.replaceState(null, "", "/api/settings"); setTimeout(() => location.reload())');
    v.ok('an address of Elpis written by the page stays an address of its server', (await textOf(tab, 'h1', /settings/)) === '/api/settings' && seen.some((s) => s.url === '/api/settings'));

    // ── Somebody else ────────────────────────────────────────────────────
    const status = async (session, headers) => (await fetch(`${core.urlMain}${base}/`, { headers: { ...headers, ...(session ? { cookie: session } : {}) }, redirect: 'manual' })).status;
    const sessionOf = async (c) => (await c.cookies()).map((k) => `${k.name}=${k.value}`).join('; ');
    const other = await contexteConnecte(browser, core.urlMain, core.comptes.admin);
    const frame = { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' };
    v.ok('the view opens for its account', (await status(await sessionOf(ctx), frame)) === 200);
    v.ok('and is nothing for another one, an administrator included', (await status(await sessionOf(other), frame)) === 404);
    const [brief] = await Promise.all([ctx.waitForEvent('page'), page.evaluate((u) => void open(u), `/webview?port=${port}`)]);
    await textOf(brief, 'a');
    const closed = `${core.urlMain}${JSON.parse(await brief.evaluate('document.body.dataset.view')).base}/`;
    const statusOf = async (url) => (await fetch(url, { headers: { origin: 'null' } })).status;
    const before = await statusOf(closed);
    await brief.close({ runBeforeUnload: true });
    await page.waitForTimeout(700);
    v.ok('its id opens nothing any more once its tab is closed', before === 200 && (await statusOf(closed)) === 404);
    await tab.evaluate(() => fetch('/api/logout-lite', { method: 'POST' }));
    await page.waitForTimeout(10_500);
    v.ok('it ends with the session', (await status('', frame)) === 404);
} finally {
    await browser.close();
    await core.arreter();
    for (const s of [app, toolHost]) { s.closeAllConnections(); s.close(); }
}
process.exit(v.bilan());
