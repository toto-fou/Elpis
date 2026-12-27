// SPDX-License-Identifier: MIT
// tests/frontend/mcptoggles-verify.mjs — MCP panel, what each chat keeps (route mock): categories, external servers (`ext:<id>` in its tools), tools left out of a category (`-<tool>`); the former global state (settings.active_mcp_ids) is ignored.
//   PERF_PORT=8922 node tests/frontend/mcptoggles-server.mjs &
//   PERF_PORT=8922 node tests/frontend/mcptoggles-verify.mjs
import { launch, gotoApp, BASE_URL } from '../perf/lib/harness.mjs';

const checks = [];
const ok = (name, cond) => { checks.push([cond ? 'PASS' : 'FAIL', name]); if (!cond) console.log('  ✗ ' + name); };

const { browser, page, errors } = await launch({ reducedMotion: 'reduce' });

const panel = page.locator('.elpis-slide-panel');
const isOn = (name) => panel.getByRole('switch', { name, exact: true }).isChecked();
const click = (name) => panel.locator('.elpis-panel-name', { hasText: name }).click();
const row = (name) => panel.locator('.elpis-panel-row', { hasText: name });
const box = (name) => panel.getByRole('checkbox', { name, exact: true });
const clickBox = (name) => panel.locator('.elpis-panel-tools label', { hasText: name }).click();
const partial = (name) => box(name).evaluate((b) => b.indeterminate);
const openChat = async (title) => { await page.locator(`text=${title}`).first().click(); await page.waitForTimeout(800); };
const newChat = async () => { await page.locator('button:has-text("Nouveau chat")').first().click(); await page.waitForTimeout(500); };
const getPuts = () => fetch(BASE_URL + '/__puts').then((r) => r.json());
/** Last tools saved for a chat, once the 600 ms wait before saving is over. */
const saved = async (id) => { await page.waitForTimeout(1000); return (await getPuts()).puts.filter((p) => p.chatId === id).at(-1)?.tools ?? []; };

try {
    page.setDefaultTimeout(45000);
    await gotoApp(page, '/');
    page.setDefaultTimeout(8000);
    await page.locator('button:has(i.ph-plug):visible').first().click();
    await page.waitForTimeout(400);

    // ── At start, no chat open ──
    ok('start: external server off despite the former settings.active_mcp_ids', !(await isOn('Qdrant distant')));
    ok('start: a server that is not visible is not in the panel', (await row('Caché').count()) === 0);

    // ── Each chat finds its own state ──
    await openChat('Chat outillé');
    ok('c1: category « Fichiers » restored on', await isOn('Fichiers'));
    ok('c1: external server restored on (ext:srv1)', await isOn('Qdrant distant'));
    ok('c1: « Terminal » still off', !(await isOn('Terminal')));
    await openChat('Chat nu');
    ok('c2: external server off, nothing left from c1', !(await isOn('Qdrant distant')));
    ok('c2: category off', !(await isOn('Fichiers')));
    await click('Qdrant distant');
    ok('external server turned on: saved with the chat', (await saved('c2')).includes('ext:srv1'));
    ok('external server turned on: nothing saved in the settings', (await getPuts()).settingsPuts.length === 0);
    await openChat('Chat outillé');
    ok('back to c1: external server on', await isOn('Qdrant distant'));
    await openChat('Chat nu');
    ok('back to c2: state read from the server (off)', !(await isOn('Qdrant distant')));
    await openChat('Chat outillé');
    await newChat();
    ok('new chat: external server off', !(await isOn('Qdrant distant')));
    ok('new chat: category off', !(await isOn('Fichiers')));

    // ── Tools one by one: c3 has « Fichiers » without edit_file ──
    await openChat('Chat filtré');
    ok('c3: category restored on', await isOn('Fichiers'));
    ok('c3: the row counts « 1/2 »', (await row('Fichiers').textContent()).includes('1/2'));
    await row('Fichiers').locator('.elpis-panel-open').click();
    await page.waitForTimeout(300);
    ok('unfolded: the category stays on', await isOn('Fichiers'));
    ok('c3: « Lire un fichier » ticked', await box('Lire un fichier').isChecked());
    ok('c3: « Modifier un fichier » not ticked (-edit_file)', !(await box('Modifier un fichier').isChecked()));
    ok('c3: « Tout » half ticked', await partial('Tout'));
    await clickBox('Modifier un fichier');
    let tools = await saved('c3');
    ok('ticked again: saved without « -edit_file », category kept', !tools.includes('-edit_file') && tools.includes('fs'));
    ok('ticked again: « Tout » ticked, nothing left to count', await box('Tout').isChecked() && !(await row('Fichiers').textContent()).includes('/2'));
    await clickBox('Lire un fichier');
    ok('unticked: saved with « -read_file »', (await saved('c3')).includes('-read_file'));

    // ── Sheet of a tool (« i » button) ──
    const sheet = page.getByRole('dialog', { name: "Détail de l'outil" });
    await panel.locator('.elpis-panel-tools > div', { hasText: 'Lire un fichier' }).getByRole('button').click();
    await page.waitForTimeout(300);
    ok('« i »: the sheet opens on the description of the tool', (await sheet.textContent()).includes('Lecteur de fichiers'));
    ok('« i »: the box has not changed', !(await box('Lire un fichier').isChecked()));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    ok('« i »: Escape closes the sheet', (await sheet.count()) === 0);

    // ── « Tout », then none, then a first tool ──
    await clickBox('Tout');
    tools = await saved('c3');
    ok('« Tout »: every tool ticked, nothing left out', await box('Lire un fichier').isChecked() && await box('Modifier un fichier').isChecked() && !tools.some((x) => x.startsWith('-')));
    await clickBox('Tout');
    tools = await saved('c3');
    ok('« Tout » cleared: the category goes off, its tools stay in view', !(await isOn('Fichiers')) && !(await box('Lire un fichier').isChecked()) && !tools.includes('fs'));
    await clickBox('Modifier un fichier');
    tools = await saved('c3');
    ok('first tool ticked: the category goes on with it alone', await isOn('Fichiers') && tools.includes('fs') && tools.includes('-read_file') && !tools.includes('-edit_file'));
    await click('Fichiers');
    ok('category turned off: nothing left out is saved', !(await saved('c3')).some((x) => x.startsWith('-')));

    // ── What is left out does not outlive its chat ──
    await newChat();
    await openChat('Chat filtré');
    ok('back to c3: category read from the server (on)', await isOn('Fichiers'));
    ok('back to c3: « Modifier un fichier » not ticked, « Lire un fichier » ticked', !(await box('Modifier un fichier').isChecked()) && await box('Lire un fichier').isChecked());

    ok('no page error', errors.length === 0);
    if (errors.length) console.log('  errors:', errors.slice(0, 5));
} catch (e) {
    ok('run without exception', false);
    console.log('  ! ' + String(e && e.message || e).split('\n').slice(0, 6).join('\n    '));
} finally {
    await browser.close();
}

const pass = checks.filter((c) => c[0] === 'PASS').length;
console.log(`\n${pass}/${checks.length} checks PASS`);
checks.forEach(([s, n]) => console.log(`  ${s === 'PASS' ? '✓' : '✗'} ${n}`));
process.exit(pass === checks.length ? 0 : 1);
