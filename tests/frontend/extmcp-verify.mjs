// SPDX-License-Identifier: MIT
// tests/frontend/extmcp-verify.mjs — an external MCP server turned on in the MCP panel goes in `active_mcp_servers` of the turn (route mock): restored with its chat, after a reload, turned on by hand, before the first message.
//
//   PERF_PORT=8931 node tests/frontend/extmcp-server.mjs &
//   PERF_PORT=8931 node tests/frontend/extmcp-verify.mjs
import { launch, gotoApp, sendAndWaitStream, BASE_URL } from '../perf/lib/harness.mjs';

const checks = [];
const ok = (name, cond) => { checks.push([cond ? 'PASS' : 'FAIL', name]); console.log((cond ? '  ✓ ' : '  ✗ ') + name); };
const items = async (route) => (await (await fetch(BASE_URL + route)).json()).items;
const hasDocx = (b) => Array.isArray(b && b.active_mcp_servers)
    && b.active_mcp_servers.some((s) => s && s.id === 'server_docx');

const { browser, page, errors } = await launch({ reducedMotion: 'reduce' });
const consoleMsgs = [];
page.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') consoleMsgs.push(m.type() + ': ' + m.text().slice(0, 300)); });

const panel = page.locator('.elpis-slide-panel').filter({ hasText: 'Internes' });
const docxOn = () => panel.getByRole('switch', { name: 'docx' }).isChecked().catch(() => null);
/** Real mouse click on the drawn switch: its input is one hidden pixel. */
const clickDocx = async () => {
    const b = await panel.locator('.elpis-panel-row', { hasText: 'docx' }).locator('.set-switch-track').boundingBox();
    if (!b) throw new Error('docx switch not found');
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
};
const openPanel = async () => {
    if (!(await panel.isVisible())) await page.locator('button[title*="MCP"]:visible').first().click();
    await page.waitForTimeout(500);
};
const openChat = async (title) => {
    await page.locator('#app').getByText(title, { exact: false }).first().click();
    await page.waitForTimeout(700);
    await openPanel();
};
/** Sends a message and returns the body of its turn. */
const turn = async (text) => {
    await sendAndWaitStream(page, text, { timeout: 20000 });
    return (await items('/__bodies')).at(-1);
};

try {
    page.setDefaultTimeout(10000);
    await fetch(BASE_URL + '/__reset');
    await gotoApp(page, '/');
    ok('app mounted', true);

    // ── 1. Chat A keeps ext:server_docx ──
    await openChat('Chat A');
    ok('MCP panel open', await panel.isVisible());
    ok('chat A: docx restored on', (await docxOn()) === true);
    ok('chat A: active_mcp_servers has docx', hasDocx(await turn('quels sont tes outils ?')));

    // ── 2. Reload on chat A: restored from the session, nothing sent to the server ──
    const before = (await items('/__toolputs')).length;
    await page.reload();
    await page.waitForFunction(() => { const a = document.getElementById('app'); return a && !a.hasAttribute('v-cloak'); }, null, { timeout: 60000 });
    await page.waitForTimeout(3000);
    await openPanel();
    ok('after a reload: docx still on', (await docxOn()) === true);
    ok('after a reload: no chat loses its tools', (await items('/__toolputs')).slice(before).every((p) => p.tools.includes('ext:server_docx')));
    ok('after a reload: active_mcp_servers has docx', hasDocx(await turn('après rechargement ?')));

    // ── 3. Chat B keeps nothing: turned on by hand ──
    await openChat('Chat B');
    ok('chat B: docx off', (await docxOn()) === false);
    await clickDocx();
    await page.waitForTimeout(1000);
    ok('chat B: docx on after the click', (await docxOn()) === true);
    const put = (await items('/__toolputs')).at(-1) || {};
    ok('chat B: saved with ext:server_docx', put.chatId === 'B' && Array.isArray(put.tools) && put.tools.includes('ext:server_docx'));
    ok('chat B: active_mcp_servers has docx', hasDocx(await turn('et maintenant ?')));

    // ── 4. New chat: turned on before the first message ──
    await page.locator('button:has-text("Nouveau chat"):visible').first().click();
    await page.waitForTimeout(600);
    await openPanel();
    ok('new chat: docx off, nothing inherited', (await docxOn()) === false);
    await clickDocx();
    await page.waitForTimeout(400);
    ok('new chat: docx on before the first message', (await docxOn()) === true);
    ok('new chat: active_mcp_servers has docx', hasDocx(await turn('premier message')));

    ok('no JS error', errors.length === 0);
    if (errors.length) console.log('  JS errors:', errors.slice(0, 5));
    if (consoleMsgs.length) console.log('  console:', consoleMsgs.slice(0, 8));
} catch (e) {
    console.log('EXCEPTION', e && e.stack || e);
    checks.push(['FAIL', 'exception: ' + (e && e.message || e)]);
} finally {
    await browser.close();
}
const fails = checks.filter((c) => c[0] === 'FAIL');
console.log(`\n${checks.length - fails.length}/${checks.length} PASS`);
process.exit(fails.length ? 1 : 0);
