// SPDX-License-Identifier: MIT
// tests/frontend/slash-verify.mjs — composer "/" menu in a browser, at the keyboard and at the mouse, against slash-server.mjs:
//   PERF_PORT=8944 node tests/frontend/slash-server.mjs &
//   PERF_PORT=8944 node tests/frontend/slash-verify.mjs
import fs from 'fs';
import { launch, gotoApp, BASE_URL } from '../perf/lib/harness.mjs';

const SHOTS = process.env.SHOTS_DIR || '/tmp/slash-shots';
fs.mkdirSync(SHOTS, { recursive: true });
const { browser, page, errors } = await launch({ reducedMotion: 'reduce' });
page.setDefaultTimeout(8000);

let failed = 0;
let count = 0;
function ok(name, condition, seen) {
    count++;
    if (!condition) failed++;
    console.log(`  ${condition ? '✓' : '✗'} ${name}${condition || seen === undefined ? '' : `  — ${JSON.stringify(seen)}`}`);
}
const is = (name, seen, expected) => ok(name, JSON.stringify(seen) === JSON.stringify(expected), seen);

const box = page.locator('.elpis-compose-col textarea');
const menu = page.locator('[data-slash-level]');
const rows = page.locator('#slash-list li[data-slash-row]');
const level = () => menu.getAttribute('data-slash-level');
const text = () => box.inputValue();
const labels = async () => (await rows.allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
const active = async () => (await page.locator('#slash-list li[aria-selected="true"]').innerText()).replace(/\s+/g, ' ').trim();
const read = (key) => page.evaluate((k) => JSON.parse(JSON.stringify(window.__racine()[k])), key);
const reset = () => fetch(BASE_URL + '/__reset');
/** Requests kept by the server whose address ends with `end`. */
const sent = async (end) => (await (await fetch(BASE_URL + '/__log')).json()).items.filter((x) => x.url.endsWith(end));

/** Types a sequence at the keyboard: words as they are, `<Key>` for a named key. */
async function type(sequence) {
    for (const part of sequence.match(/<[^>]+>|[^<]+/g)) {
        if (part[0] === '<') await page.keyboard.press(part.slice(1, -1));
        else await page.keyboard.type(part, { delay: 10 });
        await page.waitForTimeout(80);
    }
    await page.waitForTimeout(150);
}
async function clear() {
    await box.fill('');
    await box.click();
    await page.waitForTimeout(60);
}

/** Opens the page anew, on the chat of the tests. */
async function open() {
    await gotoApp(page, '/');
    await page.locator('aside').getByText('Conversation de test').first().click();
    await page.waitForFunction(() => window.__racine().messages.length > 0);
    await box.click();
}

try {
    await reset();
    await open();

    console.log('A — search');
    await type('/');
    is('the slash opens the commands', await level(), 'commands');
    ok('every command is listed', (await rows.count()) >= 16, await rows.count());
    await type('p');
    ok('names that start like it come first', /^\/(plan|prompt)/.test((await labels())[0]), await labels());
    await menu.evaluate((el) => (el.isFirst = true));
    await type('l');
    ok('the menu stays in place from one letter to the next', await menu.evaluate((el) => !!el.isFirst));
    await clear();
    await type('/crea');
    ok('a skill is found without its command', (await active()).startsWith('creation-de-skill'), await labels());
    await type('<Backspace><Backspace><Backspace><Backspace>');
    ok('erased: all the commands again', (await rows.count()) >= 16);
    const list = page.locator('#slash-list');
    await list.evaluate((l) => { l.scrollTop = 100; window.__racine().planMode = true; });
    await page.waitForTimeout(100);
    ok('a change elsewhere leaves a scrolled list in place', await list.evaluate((l) => l.scrollTop > 0));
    await page.evaluate(() => (window.__racine().planMode = false));
    await page.screenshot({ path: `${SHOTS}/commands.png` });
    await clear();
    await type('/etc/nginx');
    is('a path is no command', await menu.count(), 0);

    console.log('B — keyboard');
    await clear();
    await type('/<ArrowDown>');
    ok('the arrow moves to the second row', (await active()).startsWith('/prompt'), await active());
    await type('<ArrowUp><ArrowUp>');
    ok('and goes round, the last row in sight', (await active()).startsWith('/help')
        && (await page.locator('#slash-list li[aria-selected="true"]').evaluate((row) => {
            const r = row.getBoundingClientRect(), l = row.parentElement.getBoundingClientRect();
            return r.top >= l.top - 1 && r.bottom <= l.bottom + 1;
        })), await active());
    await clear();
    await type('/mem<Tab>');
    is('Tab completes without running', [await text(), await read('showSettingsModal')], ['/memory', false]);
    await type('<Enter>');
    is('Enter runs: Settings open on the memory', [await read('showSettingsModal'), await read('settingsTab')], [true, 'memory']);
    await page.evaluate(() => window.__racine().closeSettings(true));
    await page.waitForTimeout(400);
    await clear();
    await type('/settings us');
    ok('a page of Settings is found under its command', (await level()) === 'settings' && /Utilisation/.test(await active()), await labels());
    await clear();
    await type('/pl<Escape>an');
    is('closed by Escape, it stays closed while the word goes on', [await menu.count(), await text()], [0, '/plan']);
    await clear();
    await type('ouvre /var/log');
    is('a path in a sentence stays text', [await menu.count(), await text()], [0, 'ouvre /var/log']);
    await clear();
    await type('relis avec /redac');
    is('a name is found in a sentence', await labels(), ['redaction Rédiger une note Skills']);
    const mcp = page.locator('button[title^="MCP"]:visible').first();
    await clear();
    await mcp.click();
    await box.click();
    await type('/pl<Escape>');
    is('Escape closes the menu only, not the panel under it', [await menu.count(), await mcp.getAttribute('aria-pressed')], [0, 'true']);
    await mcp.click();

    console.log('C — plan mode');
    await clear();
    await type('/plan<Enter>');
    is('one request, no message', [(await sent('/plan-mode')).map((x) => x.body.plan_mode), (await sent('stream3')).length], [[true], 0]);
    is('the text is consumed, the mode shown', [await text(), await page.locator('[data-plan-chip]').count()], ['', 1]);
    await type('/plan on<Enter>');
    is('typed "on" while on changes nothing', (await sent('/plan-mode')).length, 1);
    await page.locator('[data-plan-chip]').click();
    await page.waitForTimeout(300);
    is('the chip switches it off', [(await sent('/plan-mode')).at(-1).body.plan_mode, await page.locator('[data-plan-chip]').count()], [false, 0]);
    await clear();
    await type('/plan off<Enter>');
    is('typed "off" while off changes nothing', (await sent('/plan-mode')).length, 2);
    const last = async () => [(await sent('/plan-mode')).at(-1).body.plan_mode, (await sent('stream3')).at(-1)?.body.messages.at(-1).content];
    await type('/plan Prépare la migration<Enter>');
    await page.waitForTimeout(500);
    is('a text after it leaves in plan mode', await last(), [true, 'Prépare la migration']);
    await type('/plan Prépare la suite<Escape><Enter>');
    await page.waitForTimeout(500);
    is('also once the menu is closed', [...(await last()), (await sent('/plan-mode')).length], [true, 'Prépare la suite', 4]);

    console.log('D — messages');
    await reset();
    await clear();
    await type('/compact<Enter>');
    is('a command never leaves as a message', [(await sent('/compress')).length, (await sent('stream3')).length], [1, 0]);
    await page.waitForTimeout(600);
    await type('cherche dans /c<Enter>');
    is('in a sentence, Enter first writes the name of the command', [await text(), (await sent('/compress')).length, (await sent('stream3')).length], ['cherche dans /compact', 1, 0]);
    await clear();
    const plans = (await sent('/plan-mode')).length;
    await type('/move<Enter>');
    is('so does it after a typing mistake', [await text(), (await sent('/plan-mode')).length], ['/plan', plans]);
    await clear();
    await type('/zzz');
    ok('a word that is no command is offered as a message', /Envoyer comme message/.test(await active()), await labels());
    await type('<Enter>');
    await page.waitForTimeout(500);
    is('and leaves as typed', (await sent('stream3')).map((x) => x.body.messages.at(-1).content), ['/zzz']);
    await box.fill('/usage');
    await page.locator('[data-send]').first().click();
    await page.waitForTimeout(400);
    is('the Send button runs a command alone', [await read('settingsTab'), (await sent('stream3')).length], ['usage', 1]);
    await page.evaluate(() => window.__racine().closeSettings(true));
    await page.waitForTimeout(400);

    console.log('E — skills and prompts');
    await clear();
    await type('/redac<Enter>');
    is('a skill is pinned and its command removed', [(await read('pinnedSkills')).map((s) => s.name), await text()], [['redaction'], '']);
    await type('Voici : /prompt <Enter>');
    ok('the first prompt takes the place of the command', /^Voici : Fais un résumé structuré/.test(await text()), await text());
    is('nothing left', (await sent('stream3')).length, 1);
    await clear();
    await type('/prompt check');
    ok('a received prompt says so', /Checklist de mise en production.*partagé/.test(await active()), await labels());

    await clear();
    const pinned = (await read('pinnedSkills')).length;
    await type('/skills <Space><ArrowDown><Space>');
    is('Space ticks as well', [(await read('pinnedSkills')).length, await text()], [pinned + 2, '/skills ']);
    await type('Crée un document');
    is('and stays a space in the message that follows', [(await read('pinnedSkills')).length, await text()], [pinned + 2, 'Crée un document']);

    console.log('F — secrets');
    await clear();
    await type('/se<Enter>j<Space>');
    is('Space ticks, the list stays', await level(), 'secret');
    await type('g<Enter>');
    await page.waitForTimeout(300);
    is('Enter takes the one that is searched, and closes', [(await sent('/secrets')).map((x) => x.body.ids), await menu.count(), await text()], [[[2], [2, 1]], 0, '']);
    await type('/se<Enter>');
    is('both boxes ticked', await page.locator('#slash-list li[aria-checked="true"]').count(), 2);
    await type('<Enter>');
    is('Enter clears none of them', [(await sent('/secrets')).length, await menu.count()], [2, 0]);
    await type('/se<Enter>');
    await page.screenshot({ path: `${SHOTS}/secrets.png` });
    await type('<Escape>');
    is('Escape leaves an empty message', [await menu.count(), await text()], [0, '']);

    console.log('G — background tasks');
    await type('/jo<Enter>');
    ok('the tasks of the chat, then the others', /pytest/.test((await labels())[0]) && /serveur/.test((await labels()).at(-1)), await labels());
    await type('<Enter>');
    ok('the first Enter asks on the row', /Arrêter « pytest » \?/.test(await active()) && !(await sent('/stop')).length, await active());
    await type('<Escape>');
    is('Escape cancels the question only', [await level(), /\?/.test(await active())], ['jobs', false]);
    await type('<Enter><Enter>');
    await page.waitForTimeout(300);
    is('the second one stops', (await sent('/stop')).map((x) => x.body), [{ ids: ['j-00000001'] }]);

    await reset();
    await type('/jobs stop all');
    await page.locator('[data-send]').dblclick();
    await page.waitForTimeout(300);
    is('a double click on Send asks, and does not answer', [(await sent('/stop')).length, /\?/.test(await active())], [0, true]);
    await page.setViewportSize({ width: 390, height: 780 });
    await page.waitForTimeout(300);
    const [ask, line] = await page.locator('.elpis-slash-ask').evaluate((x) => [x, x.parentElement].map((e) => [e.scrollWidth, e.clientWidth, e.scrollHeight, e.clientHeight]));
    ok('the question is read in full on a phone', ask[0] <= ask[1] && ask[2] <= line[3], [ask, line]);
    await page.screenshot({ path: `${SHOTS}/question.png` });
    await page.setViewportSize({ width: 1440, height: 900 });
    await type('<Escape><Escape>');

    console.log('H — sandbox');
    await reset();
    await clear();
    const confirm = page.locator('[role="dialog"]', { hasText: 'Passer au réseau' });
    // The other pages have no data here, and say so: only the notices of the sandbox count.
    const toasts = async () => (await read('toasts')).filter((x) => x.key).map((x) => x.message);
    await type('/sandb<Enter>');
    await rows.first().waitFor();
    ok('the network in use is the active row', /^Isolé total Aucun accès à Internet isolé$/.test(await active()), await labels());
    is('screen readers are told which one it is', await page.locator('#slash-list li[aria-current="true"]').innerText().then((x) => x.split('\n')[0]), 'Isolé total');
    is('no console for an ordinary account', (await labels()).slice(3), ['Redémarrer Repart d\'une sandbox neuve ; vos fichiers restent.', 'Paramètres']);
    await page.screenshot({ path: `${SHOTS}/sandbox.png` });
    await type('filtré<Enter>');
    ok('a network is confirmed in the window of the page', await confirm.isVisible());
    await page.screenshot({ path: `${SHOTS}/sandbox-confirm.png` });
    await type('<Escape>');
    await page.waitForTimeout(300);
    is('Escape changes nothing', [await confirm.count(), (await sent('/sandbox/me')).length, await text()], [0, 0, '']);
    await type('/sandbox ');
    await page.locator('[data-slash-row]', { hasText: 'Navigation' }).dblclick();
    await page.waitForTimeout(250);
    ok('the second click of a double click is no answer', await confirm.isVisible());
    await type('<Escape>');
    await page.waitForTimeout(300);
    await type('/sandbox navig');
    for (let i = 0; i < 3; i++) await page.keyboard.down('Enter').then(() => page.waitForTimeout(100));
    ok('nor is a held Enter', await confirm.isVisible());
    await page.keyboard.up('Enter');
    await type('<Escape>');
    await page.waitForTimeout(300);
    await type('/sandbox filtré<Enter>');
    await confirm.getByRole('button', { name: 'Changer de réseau' }).click();
    await page.waitForTimeout(500);
    is('confirmed, it is applied and said', [(await sent('/sandbox/me')).map((x) => x.body.network_profile_id), await toasts()], [['work'], ['Réseau : Sites de travail']]);
    is('the caret is back in the message', await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA');
    await type('/sandbox ');
    ok('the list follows', (await active()).startsWith('Sites de travail'), await labels());
    await type('redé<Enter>');
    await page.getByRole('button', { name: 'Redémarrer', exact: true }).click();
    await page.waitForTimeout(400);
    is('a restart says that it runs', await toasts(), ['Redémarrage…']);
    await page.waitForTimeout(1500);
    is('then that it is done, in the same place', [await toasts(), (await sent('/restart')).length], [['Sandbox redémarrée.'], 1]);
    await fetch(BASE_URL + '/__lock');
    await type('/sandbox ');
    await page.waitForTimeout(200);
    is('a network set by the administrator: shown, refused', await page.locator('#slash-list li[aria-disabled="true"]').count(), 3);
    await page.screenshot({ path: `${SHOTS}/sandbox-locked.png` });
    await type('navig<Enter>');
    is('nothing is asked', [await confirm.count(), (await sent('/sandbox/me')).length], [0, 1]);
    await clear();
    await type('/sandbox param<Enter>');
    await page.waitForTimeout(400);
    is('its settings are one row away', [await read('showSettingsModal'), await read('settingsTab')], [true, 'sandbox']);
    await page.evaluate(() => window.__racine().closeSettings(true));
    await page.waitForTimeout(400);

    console.log('I — mouse');
    await clear();
    await page.locator('[data-catalogue-plus]').click();
    await page.locator('[data-catalogue-commandes]').click();
    await page.waitForTimeout(250);
    is('"+" leads to all the commands', [await text(), await level()], ['/', 'commands']);
    await page.locator('[data-slash-row]', { hasText: '/secret' }).click();
    is('a click opens a list', await level(), 'secret');
    await page.mouse.click(720, 200);
    await page.waitForTimeout(200);
    is('a click elsewhere closes it and removes the command', [await menu.count(), await text()], [0, '']);
    await box.click();
    await type('/skills re');
    await page.mouse.click(720, 200);
    await page.waitForTimeout(200);
    is('but keeps a search', [await menu.count(), await text()], [0, '/skills re']);

    console.log('J — long list');
    await page.route('**/api/skills', (r) => r.fulfill({ json: { skills: Array.from({ length: 300 }, (_, i) => ({ name: `skill-${i}`, description: 'x', domain: 'd' })) } }));
    await page.evaluate(() => window.__racine().preloadCatalogue(true));
    await page.waitForFunction(() => window.__racine().catalogueSkills.length === 300);
    await clear();
    await type('/skills ');
    is('only the first rows are drawn', await rows.count(), 40);
    await page.locator('#slash-list').evaluate((l) => (l.scrollTop = l.scrollHeight));
    await page.waitForTimeout(150);
    ok('more of them on scroll', (await rows.count()) > 40, await rows.count());
    await type('<ArrowUp>');
    ok('the arrow reaches the last one', (await active()).startsWith('skill-299'), await active());
    await page.setViewportSize({ width: 390, height: 780 });
    await page.waitForTimeout(300);
    ok('nothing overflows on a narrow screen', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `${SHOTS}/narrow.png` });
    await page.setViewportSize({ width: 1440, height: 900 });

    console.log('K — new chat');
    await clear();
    await type('/new<Enter>');
    await page.waitForTimeout(300);
    is('/new opens an empty chat', [await read('currentChatId'), (await read('messages')).length], [null, 0]);
    await reset();
    await type('/plan<Enter>');
    is('plan mode is armed without a request', [(await sent('')).length, await page.locator('[data-plan-chip]').count()], [0, 1]);
    await type('bonjour<Enter>');
    await page.waitForTimeout(700);
    is('the new chat is created with it', [(await sent('/new')).map((x) => x.body.plan_mode), (await sent('stream3')).length, (await sent('/plan-mode')).length], [[true], 1, 0]);
    is('and switched off with the plan', await page.locator('[data-plan-chip]').count(), 0);

    console.log('L — effort of a model that the message loads');
    await fetch(BASE_URL + '/__unload');
    await open();
    await type('/effort ');
    is('not loaded: the list says so', [await rows.count(), /une fois le modèle chargé/.test(await menu.innerText())], [0, true]);
    await clear();
    await type('bonjour<Enter>');
    await type('/effort ');
    is('still empty during the load', await rows.count(), 0);
    await rows.first().waitFor();
    is('it fills by itself, during the reply', [await read('isStreaming'), await labels()], [true, ['Auto', 'low', 'high']]);
    await page.screenshot({ path: `${SHOTS}/effort.png` });
    await type('high<Enter>');
    is('and sets the effort', [await read('isStreaming'), (await read('samplingOverride')).reasoning_effort, await text()], [true, 'high', '']);
} catch (e) {
    ok('unexpected: ' + e.message, false);
    await page.screenshot({ path: `${SHOTS}/broken.png` }).catch(() => {});
} finally {
    const js = errors.filter((x) => !/ResizeObserver|favicon/.test(x));
    is('no error in the page', js, []);
    await browser.close();
}
console.log(`\n${count - failed}/${count} OK`);
process.exit(failed ? 1 : 0);
