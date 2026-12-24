// SPDX-License-Identifier: MIT
/** tests/frontend/reel/mcp-reel-verify.mjs — external MCP servers against the real TS core and a fake MCP server: two-pane manager (template, encrypted credentials never read back, test, unsaved-changes guard), per-chat switch, tool call during a turn, server shared by the admin */
// Run: ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=/opt/pw-browsers/chromium] node tests/frontend/reel/mcp-reel-verify.mjs
import { demarrerCoreReel, lancerNavigateur, contexteConnecte, attendreMontage, verifications, Client, messagesFixture } from '../lib/core-reel.mjs';
import { demarrerFauxMcp } from '../lib/faux-mcp.mjs';

const STREAMING = 'button[title="Arrêter la génération"]';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const TOOL = { name: 'search_docs', description: 'Searches the internal documentation.', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, reponse: (a) => `DOC-FOUND: ${a.query}` };
// The fake engine calls the offered MCP tool (name read from `tools`), then concludes on the next turn.
const callTool = (pattern, query) => (d) => {
    const nom = (d.tools || []).map((t) => t.function && t.function.name).find((n) => pattern.test(String(n)));
    return nom ? { appels: [{ nom, args: { query } }] } : { contenu: `TOOL-MISSING ${JSON.stringify((d.tools || []).map((t) => t.function && t.function.name))}` };
};

const v = verifications('mcp-reel');
const mcp = await demarrerFauxMcp({ nom: 'wiki', outils: [TOOL] });
const sharedMcp = await demarrerFauxMcp({ nom: 'shared-docs', outils: [{ ...TOOL, name: 'read_shared', reponse: (a) => `SHARED-READ: ${a.query}` }] });
const core = await demarrerCoreReel({ tokParS: 200 });
const browser = await lancerNavigateur();
try {
    const admin = new Client(core.urlMain);
    await admin.req('POST', '/api/login-lite', core.comptes.admin);
    const chats = [];
    for (const title of ['Documented project', 'Project without tool']) {
        const { id } = await admin.req('POST', '/api/saved/chats/new', {});
        await admin.req('PUT', `/api/saved/chats/${id}/save-messages`, { title, messages: messagesFixture(1, title) });
        chats.push({ id, title });
    }
    const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.admin);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    const settingsPuts = [];
    const toolsPuts = [];
    const turns = [];
    page.on('request', (r) => {
        const p = new URL(r.url()).pathname;
        if (r.method() === 'PUT' && p === '/api/settings') settingsPuts.push(r.postDataJSON());
        if (r.method() === 'PUT' && /\/api\/saved\/chats\/[^/]+\/tools$/.test(p)) toolsPuts.push({ chat: p.split('/')[4], ...r.postDataJSON() });
        if (r.method() === 'POST' && p === '/api/chat-saved-stream3') turns.push(r.postDataJSON());
    });
    const openChat = async (title) => {
        await page.locator('[data-chat-row]', { hasText: title }).first().click();
        await page.waitForFunction((t) => document.body.innerText.includes(t), `${title} : question 1`, { timeout: 15000 }).catch(() => {});
        await pause(700);
    };
    const panel = page.locator('.elpis-slide-panel');
    const openPanel = async () => {
        const b = await panel.filter({ hasText: 'Externes' }).first().boundingBox().catch(() => null);
        if (!(b && b.width > 100)) await page.locator('button:has(i.ph-plug):visible').first().click();
        await panel.filter({ hasText: 'Externes' }).first().waitFor({ timeout: 5000 }).catch(() => {});
        await pause(300);
    };
    const panelRow = (name) => panel.locator('label', { hasText: name }).first();
    const checked = async (name) => panelRow(name).locator('input[type="checkbox"]').isChecked().catch(() => null);
    const turn = async (text) => {
        await page.locator('textarea[placeholder]').last().fill(text);
        await page.locator('button:has(i.ph-paper-plane-right)').last().click();
        await page.waitForSelector(STREAMING, { timeout: 10000 }).catch(() => {});
        await page.waitForSelector(STREAMING, { state: 'detached', timeout: 30000 }).catch(() => {});
        await pause(400);
    };
    await page.goto(core.urlMain + '/');
    await attendreMontage(page);
    // A used chat gets its (empty) tool list set by the core at end of turn; never used, it keeps the current state.
    await openChat(chats[1].title);
    await turn('First turn, without any tool.');
    await openChat(chats[0].title);

    // ── Form: template, credentials, encrypted save ──
    await openPanel();
    await page.locator('[title="Gérer / ajouter un serveur"]').first().click();
    const win = page.locator('[role="dialog"][aria-labelledby="mcp-titre"]');
    const detail = win.locator('section');
    const bar = detail.locator('footer');
    await detail.locator('#mcp-name').waitFor({ timeout: 10000 });
    const newRow = win.locator('nav [data-mcp-row]').first();
    v.ok('opening without a server: the "new server" row is first and current, its detail ready to fill', (await newRow.innerText()).trim() === 'Nouveau serveur'
        && (await newRow.getAttribute('aria-current')) === 'true' && (await detail.locator('h4').first().innerText()).trim() === 'Nouveau serveur');
    await detail.getByRole('button', { name: 'Wiki.js', exact: true }).click();
    v.ok('Wiki.js template: name, Bearer mode and X-API-Key row set', (await detail.locator('#mcp-name').inputValue()) === 'Wiki.js'
        && (await detail.locator('#mcp-auth').inputValue()) === 'bearer' && (await detail.locator('input[placeholder="X-API-Key"]').inputValue()) === 'X-API-Key');
    await detail.locator('#mcp-name').fill('Wiki');
    await detail.locator('#mcp-url').fill(mcp.url);
    await detail.locator('input[placeholder="jeton seul, sans « Bearer »"]').fill('THE-BEARER');
    await detail.locator('input[placeholder="valeur"]').fill('THE-API-KEY');
    await bar.locator('button.adm-btn--primary', { hasText: 'Ajouter' }).click();
    await pause(900);
    const sent = settingsPuts.flatMap((p) => p.mcp_servers || []).find((s) => s.name === 'Wiki');
    v.ok('add: token and header are sent to the core', !!sent && sent.auth_secret === 'THE-BEARER' && JSON.stringify(sent.headers) === JSON.stringify([{ name: 'X-API-Key', value: 'THE-API-KEY' }]), JSON.stringify(sent));
    const reread = await admin.req('GET', '/api/settings');
    const stored = (reread.mcp_servers || []).find((s) => s.name === 'Wiki');
    v.ok('core: server saved, no secret read back in clear', !!stored && !JSON.stringify(reread).includes('THE-BEARER') && !JSON.stringify(reread).includes('THE-API-KEY'), JSON.stringify(stored));
    // No reload: the list read back from the core (has_auth / has_value flags) has replaced the typed copy in the browser state.
    const state = await page.evaluate(() => {
        const r = window.__racine();
        return { raw: JSON.stringify({ s: r.settings, f: r.mcpForm }), srv: (r.settings.mcp_servers || []).find((x) => x.name === 'Wiki'), sel: r.mcpSel };
    });
    v.ok('browser state: no secret in clear after adding, core flags read back', !/THE-BEARER|THE-API-KEY/.test(state.raw) && state.srv?.has_auth === true
        && state.srv?.headers?.[0]?.has_value === true, JSON.stringify({ leak: (state.raw.match(/.{0,80}(THE-BEARER|THE-API-KEY).{0,40}/g) || []).slice(0, 3), srv: state.srv }));
    v.ok('after adding: the server is selected in the list and open on the right', state.sel === `p:${stored && stored.id}`
        && (await win.locator('[data-mcp-row][aria-current="true"]', { hasText: 'Wiki' }).count()) === 1, String(state.sel));
    const values = detail.locator('input[placeholder="inchangé"]');
    v.ok('immediate editing: header name restored, values never read back', (await detail.locator('input[placeholder="X-API-Key"]').first().inputValue()) === 'X-API-Key'
        && (await values.count()) >= 2 && (await values.first().inputValue()) === '', JSON.stringify(await detail.locator('input').evaluateAll((l) => l.map((i) => [i.placeholder, i.value]))));
    const testResponse = page.waitForResponse((r) => r.url().includes('/api/mcp/test'), { timeout: 20000 }).catch(() => null);
    await bar.locator('button', { hasText: 'Tester' }).click();
    const response = await testResponse;
    const testBody = response ? await response.json().catch(() => ({})) : {};
    const seenHeaders = mcp.etat.entetes.at(-1) || {};
    v.ok('test: the core adds the stored secrets and lists the tool', testBody.ok === true && JSON.stringify(testBody.tools || []).includes('search_docs')
        && seenHeaders.authorization === 'Bearer THE-BEARER' && seenHeaders['x-api-key'] === 'THE-API-KEY', JSON.stringify({ testBody, a: seenHeaders.authorization, k: seenHeaders['x-api-key'] }));
    // The "added" confirmation may still hold the bar for a moment.
    await bar.filter({ hasText: /1 outil/ }).waitFor({ timeout: 5000 }).catch(() => {});
    v.ok('test: the result appears in the bar', /1 outil/.test(await bar.innerText()), await bar.innerText());
    await detail.locator('#mcp-name').fill('Wiki edited');
    await page.keyboard.press('Escape');
    await pause(200);
    const guard = win.locator('section footer[role="alert"]', { hasText: 'Modifications non enregistrées' });
    v.ok('Escape with unsaved input: the guard keeps the window open', await win.isVisible() && (await guard.count()) === 1);
    await guard.getByRole('button', { name: 'Abandonner' }).click();
    await pause(300);
    v.ok('discard: the window closes, nothing is saved', !(await win.isVisible().catch(() => false)) && !settingsPuts.some((p) => (p.mcp_servers || []).some((s) => s.name === 'Wiki edited')));

    // ── Per-chat switch: saved, restored, never sticky ──
    await openChat(chats[0].title);
    await openPanel();
    v.ok('MCP panel: "Wiki" listed, off in this chat', await panelRow('Wiki').count() === 1 && (await checked('Wiki')) === false);
    await panelRow('Wiki').click();
    await pause(1100);
    const putA = [...toolsPuts].reverse().find((p) => p.chat === chats[0].id);
    v.ok('switch on: PUT /tools of the chat with "ext:<id>", no global setting', !!putA && (putA.tools || []).includes(`ext:${stored && stored.id}`)
        && !settingsPuts.some((p) => 'active_mcp_ids' in p), JSON.stringify(putA));
    await openChat(chats[1].title);
    await openPanel();
    v.ok('other chat: "Wiki" off (each chat has its own state)', (await checked('Wiki')) === false);
    await openChat(chats[0].title);
    await openPanel();
    v.ok('back: "Wiki" on again, from the core', (await checked('Wiki')) === true);
    await page.reload();
    await attendreMontage(page);
    await openChat(chats[0].title);
    await openPanel();
    v.ok('after reload: still on', (await checked('Wiki')) === true);

    // ── Turn: the external server's tool is offered, called, its result goes back to the engine ──
    const n0 = core.llm.completions().length;
    core.llm.scripter(callTool(/search_docs/, 'licences'), 'According to the documentation, DOC-READ.');
    await turn('What does the doc say about licences?');
    v.ok('turn: active_mcp_servers carries the server', (turns.at(-1).active_mcp_servers || []).some((s) => s && s.id === (stored && stored.id)), JSON.stringify(turns.at(-1).active_mcp_servers));
    const calls = core.llm.completions().slice(n0);
    v.ok('turn: the engine receives the external server\'s tool', calls.length >= 1 && JSON.stringify(calls[0].corps.tools || []).includes('search_docs'));
    v.ok('turn: the core calls the tool with the credentials', mcp.etat.appels.some((a) => a.nom === 'search_docs' && a.args.query === 'licences') && (mcp.etat.entetes.at(-1) || {}).authorization === 'Bearer THE-BEARER');
    v.ok('turn: the tool result goes back to the engine', calls.length === 2 && JSON.stringify(calls[1].corps.messages || []).includes('DOC-FOUND: licences'), String(calls.length));
    v.ok('turn: final answer shown with the tool call', (await page.evaluate(() => document.body.innerText)).includes('DOC-READ') && (await page.locator('#app', { hasText: 'search_docs' }).count()) > 0);
    await page.locator('button[title="Nouveau chat (Ctrl+Maj+O)"]').last().click();
    await openPanel();
    v.ok('new chat: "Wiki" off', (await checked('Wiki')) === false);
    await page.close();

    // ── Server shared by the admin: visible to alice, usable in her turn ──
    const published = await admin.req('POST', '/api/mcp/shared-servers', { name: 'Shared docs', type: 'http', url: sharedMcp.url, auth_mode: '', enabled: true });
    const ctxA = await contexteConnecte(browser, core.urlMain, core.comptes.user);
    const pa = await ctxA.newPage();
    pa.on('pageerror', (e) => errors.push(String(e.message || e)));
    await pa.goto(core.urlMain + '/');
    await attendreMontage(pa);
    await pa.locator('[data-chat-row]', { hasText: core.chats[0].titre }).first().click();
    await pause(800);
    await pa.locator('button:has(i.ph-plug):visible').first().click();
    await pa.locator('[title="Gérer / ajouter un serveur"]').first().click();
    await pa.locator('[data-mcp-row]', { hasText: 'Shared docs' }).first().click({ timeout: 10000 }).catch(() => {});
    v.ok('alice: published server is read only, no bar, neither test nor save', (await pa.locator('[role="dialog"] section', { hasText: 'Sans authentification' }).count()) === 1
        && (await pa.locator('[role="dialog"] section footer').count()) === 0
        && (await pa.locator('[role="dialog"] section').getByRole('button', { name: /Tester|Enregistrer/ }).count()) === 0);
    await pa.locator('[role="dialog"] label', { hasText: 'Afficher dans le panneau MCP' }).first().click({ timeout: 10000 }).catch(() => {});
    await pause(600);
    await pa.keyboard.press('Escape');
    await pause(300);
    const sharedRow = pa.locator('.elpis-slide-panel label', { hasText: 'Shared docs' }).first();
    await sharedRow.waitFor({ timeout: 5000 }).catch(() => {});
    v.ok('alice: shared server shown in the panel, marked as published for everyone', await sharedRow.count() === 1 && (await sharedRow.locator('[title*="publié pour tous"]').count()) === 1, JSON.stringify(published).slice(0, 120));
    await sharedRow.click();
    await pause(1100);
    core.llm.scripter(callTool(/read_shared/, 'charter'), 'Answer based on SHARED-DONE.');
    await pa.locator('textarea[placeholder]').last().fill('Read the shared charter.');
    await pa.locator('button:has(i.ph-paper-plane-right)').last().click();
    await pa.waitForFunction(() => document.body.innerText.includes('SHARED-DONE'), null, { timeout: 30000 }).catch(() => {});
    v.ok('alice: the shared tool is called and the answer shown', sharedMcp.etat.appels.some((a) => a.nom === 'read_shared' && a.args.query === 'charter')
        && (await pa.evaluate(() => document.body.innerText)).includes('SHARED-DONE'));
    v.ok('no JS error', errors.length === 0, errors.join(' | '));
} finally {
    await browser.close();
    await core.arreter();
    await mcp.arreter();
    await sharedMcp.arreter();
}
process.exit(v.bilan());
