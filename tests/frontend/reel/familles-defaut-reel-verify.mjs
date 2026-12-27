// SPDX-License-Identifier: MIT
/** tests/frontend/reel/familles-defaut-reel-verify.mjs — new installation on the real core: before any turn, an account that is not an administrator sees the families of the manifest in the MCP panel (simulated tool host, families of the account), turns them on and the model gets their tools; the console sees them too */
// Run: ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=/opt/pw-browsers/chromium] node tests/frontend/reel/familles-defaut-reel-verify.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { demarrerCoreReel, lancerNavigateur, contexteConnecte, attendreMontage, verifications, Client, apparait } from '../lib/core-reel.mjs';
import { demarrerFauxMcp } from '../lib/faux-mcp.mjs';

const STREAMING = 'button[title="Arrêter la génération"]';
const TOKEN = 'token-of-the-tool-host';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const v = verifications('familles-defaut-reel');
const toolHost = await demarrerFauxMcp({ nom: 'tool-host', outils: [{ name: 'read_file', description: 'Reads a file of the sandbox.', _meta: { category: { name: 'fs', label: 'Files' } }, reponse: () => 'content' }] });
// mcp.json of a new installation: one family of the tool host and the families of the account, nothing else.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'elpis-default-families-'));
const manifest = path.join(folder, 'mcp.json');
fs.writeFileSync(manifest, JSON.stringify({
    version: 1,
    mcpServers: {
        'elpis-fs': { type: 'http', url: toolHost.url, headers: { Authorization: `Bearer ${TOKEN}` }, 'x-elpis': { role: 'toolhost', host: 'main', families: ['fs'] } },
        ...Object.fromEntries(['chart', 'memory', 'skill', 'todo'].map((f) => [`elpis-${f}`, { type: 'inprocess', 'x-elpis': { role: 'app', families: [f] } }])),
    },
}));
// The harness sets LOCAL_MCP_URL, which wins over the address of the tool host entries: here it is the simulated host.
const core = await demarrerCoreReel({ tokParS: 200, envSup: { APP_MCP_MANIFEST: manifest, LOCAL_MCP_URL: toolHost.url } });
const browser = await lancerNavigateur();
try {
    const alice = new Client(core.urlMain);
    await alice.req('POST', '/api/login-lite', core.comptes.user);
    let seen = [];
    for (let n = 0; n < 50 && seen.length < 2; n++) {
        seen = ((await alice.req('GET', '/api/mcp/categories')).categories || []).map((c) => c.name);
        if (seen.length < 2) await pause(200);
    }
    v.ok('API: the account sees fs and chart before any turn', JSON.stringify(seen) === JSON.stringify(['chart', 'fs']), seen.join(', '));
    v.ok('main presents the token of the tool host', toolHost.etat.entetes.length > 0 && toolHost.etat.entetes.every((h) => h.authorization === `Bearer ${TOKEN}`));
    const adminConsole = new Client(core.urlAdmin);
    await adminConsole.req('POST', '/api/login-lite', core.comptes.admin);
    const live = Object.keys(((await adminConsole.req('GET', '/api/admin/mcp/manifest')).manifest || {}).live_categories || {}).sort();
    v.ok('console: live families read from the cache written by main', ['chart', 'fs', 'skill'].every((c) => live.includes(c)), live.join(', '));

    const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    await page.goto(core.urlMain + '/');
    await attendreMontage(page);
    await page.locator('[data-chat-row]', { hasText: core.chats[0].titre }).first().click();
    await pause(600);
    await page.locator('button:has(i.ph-plug):visible').first().click();
    const panel = page.locator('.elpis-slide-panel').filter({ hasText: 'Internes' }).first();
    const row = (label) => panel.locator('label', { hasText: label }).first();
    v.ok('MCP panel: « Fichiers » and « Graphiques » offered', await apparait(row('Fichiers')) && await apparait(row('Graphiques')));
    v.ok('MCP panel: no « Aucune catégorie d\'outils active »', !(await panel.getByText('Aucune catégorie d\'outils active').isVisible().catch(() => false)));
    v.ok('skills, memory and tasks have no switch', !(await panel.locator('label', { hasText: /Skills|Mémoire|Tâches/ }).count()));

    await row('Fichiers').click();
    await row('Graphiques').click();
    await pause(300);
    const before = core.llm.completions().length;
    await page.locator('textarea[placeholder]').last().fill('Read the file and draw a chart.');
    await page.locator('button:has(i.ph-paper-plane-right)').last().click();
    await page.waitForSelector(STREAMING, { timeout: 10000 }).catch(() => {});
    await page.waitForSelector(STREAMING, { state: 'detached', timeout: 30000 }).catch(() => {});
    const turn = core.llm.completions().slice(before).find((r) => r.corps && Array.isArray(r.corps.tools));
    const offered = ((turn && turn.corps.tools) || []).map((t) => t.function && t.function.name);
    v.ok('turn: the model gets read_file (tool host) and the chart_* tools turned on', offered.includes('read_file') && offered.some((n) => String(n).startsWith('chart_')), offered.join(', '));
    v.ok('turn: the skills are always there', offered.includes('skill_save'), offered.join(', '));
    v.ok('no JS error', errors.length === 0, errors.join(' | '));
} finally {
    await browser.close();
    await core.arreter();
    await toolHost.arreter();
    fs.rmSync(folder, { recursive: true, force: true });
}
process.exit(v.bilan());
