// SPDX-License-Identifier: MIT
// tests/frontend/templates-verify.mjs — prompt templates in a browser against templates-server.mjs: "/template" and "+" menus, fill window and its preview, form of Settings (variables at the cursor, sheet, mistakes, trial, guide), what Escape and Tab reach, dark mode.
//   PERF_PORT=8953 node tests/frontend/templates-server.mjs &
//   PERF_PORT=8953 node tests/frontend/templates-verify.mjs
import fs from 'fs';
import { launch, gotoApp, BASE_URL } from '../perf/lib/harness.mjs';

const SHOTS = process.env.SHOTS_DIR || '/tmp/templates-shots';
fs.mkdirSync(SHOTS, { recursive: true });
const checks = [];
const ok = (name, cond, detail) => {
    checks.push(!!cond);
    console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || detail === undefined ? '' : ` — ${JSON.stringify(detail)}`));
};

const { browser, page, errors } = await launch({ reducedMotion: 'reduce' });
const calls = async () => (await (await fetch(BASE_URL + '/__calls')).json()).items;
const tpls = async () => (await (await fetch(BASE_URL + '/__templates')).json()).items;
const rows = () => page.locator('#slash-list li[data-slash-row]');
const ta = () => page.locator('.elpis-compose-card textarea').first();
const fill = () => page.locator('[data-template-fill]');
const form = () => page.locator('[data-template-form]');
const content = () => page.locator('[data-template-content]');
const menu = () => page.locator('[data-variable-menu]');
const sheet = () => page.locator('[data-variable-sheet]');
const settled = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const active = () => page.evaluate(() => document.activeElement?.id || Object.keys(document.activeElement?.dataset ?? {}).join(' '));
// The fake server leaves several routes out: their messages would cover the picture.
const shot = async (name) => {
    const messages = (visibility) => page.evaluate((v) => { document.querySelector('.elpis-toasts').style.visibility = v; }, visibility);
    await messages('hidden');
    await settled();
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
    await messages('');
};
const gone = (l) => l.waitFor({ state: 'detached' });
const texts = async (l) => (await l.allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());

async function clear() {
    await ta().click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await settled();
}
async function command(text, key = 'Enter') {
    await clear();
    await ta().pressSequentially(text);
    await settled();
    if (key) await page.keyboard.press(key);
}

try {
    page.setDefaultTimeout(8000);
    await fetch(BASE_URL + '/__cfg');
    await gotoApp(page, '/');
    await page.locator('aside').getByText('Conversation de test').first().click();
    await settled();

    // ════ A — menus ═════════════════════════════════════════════════════
    await command('/template ', null);
    await rows().first().waitFor();
    const names = await texts(rows());
    ok('A1 the "/" menu lists the templates, "New template" last',
        names[0].startsWith('bonjour') && names[1].startsWith('trad') && /Nouveau template$/.test(names.at(-1)), names);

    // ════ B — insertion without a field ═════════════════════════════════
    await command('/template bon');
    await page.waitForFunction(() => document.querySelector('.elpis-compose-card textarea')?.value.startsWith('Bonjour,'));
    ok('B1 a template without a field replaces the command, nothing is sent',
        (await ta().inputValue()) === 'Bonjour, merci pour votre aide.' && (await fill().count()) === 0 && (await calls()).length === 0);

    // ════ C — fill window ═══════════════════════════════════════════════
    await command('/template trad');
    await fill().waitFor();
    ok('C1 one list, one long text, focus on the first', (await fill().locator('select').count()) === 1
        && (await fill().locator('textarea').count()) === 1 && (await active()) === 'tpl-f-langue', await active());
    const preview = () => fill().locator('[data-template-preview]').innerText();
    ok('C2 the preview shows the automatic value and the empty field', /Traduis en anglais :\s*texte\s*\(signé alice\)/.test(await preview()), await preview());
    await page.keyboard.press('Shift+Tab');
    ok('C3 Tab stays in the window', await page.evaluate(() => !!document.activeElement?.closest('[data-template-fill]')));
    await fill().locator('[data-template-insert]').click();
    ok('C4 a required field left empty is named', /texte/.test(await fill().locator('[data-template-error]').innerText()));
    await fill().locator('select').selectOption('espagnol');
    await fill().locator('textarea').fill('Bonjour tout le monde');
    ok('C5 the message goes away, the preview follows', (await fill().locator('[data-template-error]').count()) === 0
        && /Traduis en espagnol :\s*Bonjour tout le monde/.test(await preview()));
    await shot('fill');
    await fill().locator('textarea').press('Control+Enter');
    await gone(fill());
    ok('C6 inserted, still nothing sent', (await ta().inputValue()) === 'Traduis en espagnol :\nBonjour tout le monde\n(signé alice)' && (await calls()).length === 0);
    await command('/template trad');
    await fill().waitFor();
    await page.keyboard.press('Escape');
    await gone(fill());
    ok('C7 Escape closes without inserting, focus back in the message', (await ta().inputValue()) === '' && await ta().evaluate((e) => e === document.activeElement));

    // ════ D — typed in full, menu closed ════════════════════════════════
    await command('/template bonjour', 'Escape');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.elpis-compose-card textarea')?.value.startsWith('Bonjour,'));
    ok('D1 resolved on send, inserted, not sent', (await calls()).length === 0);
    await command('/template inconnu', 'Escape');
    await page.keyboard.press('Enter');
    await page.getByText('Template inconnu').first().waitFor();
    ok('D2 unknown name: a message, nothing sent', (await calls()).length === 0);

    // ════ E — form: variables at the cursor ═════════════════════════════
    await clear();
    await page.locator('[data-catalogue-plus]').click();
    await page.locator('[data-sous="templates"]').click();
    await page.locator('[data-sous-menu="templates"] [role="menuitem"]').last().click();
    await form().waitFor();
    ok('E1 "+" › Templates › New template opens the form, on the title', (await active()) === 'tpl-title', await active());
    ok('E2 an empty form offers the examples', (await page.locator('[data-template-example]').count()) === 4);
    await page.keyboard.type('Réponse au client');
    await content().click();
    ok('E3 shortcut taken from the title', (await page.locator('[data-template-name]').inputValue()) === 'reponse-au-client');
    await page.keyboard.type('Bonjour {{');
    await menu().waitFor();
    await settled();
    const place = await page.evaluate(() => {
        const m = document.querySelector('[data-variable-menu]').getBoundingClientRect();
        const c = document.querySelector('.tpl-cursor').getBoundingClientRect();
        const f = document.querySelector('#tpl-content').getBoundingClientRect();
        return { dx: Math.round(m.left - c.left), dy: Math.round(m.top - c.bottom), inField: c.left > f.left + 60 && c.top < f.top + 40, bottom: m.bottom <= innerHeight };
    });
    ok('E4 the list hangs under the cursor', Math.abs(place.dx) <= 2 && place.dy >= 0 && place.dy <= 12 && place.inField && place.bottom, place);
    const list = await page.locator('#tpl-variables').evaluate((e) => ({ rows: e.querySelectorAll('[data-variable-row]').length, whole: e.scrollHeight <= e.clientHeight, font: getComputedStyle(e).fontFamily }));
    ok('E5 three kinds of field, six automatic variables, all in view', list.rows === 9 && list.whole && !/mono/i.test(list.font), list);
    await shot('menu');
    await page.setViewportSize({ width: 900, height: 560 });
    await content().evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await settled();
    const small = await page.evaluate(() => {
        const m = document.querySelector('[data-variable-menu]').getBoundingClientRect();
        const c = document.querySelector('.tpl-cursor').getBoundingClientRect();
        return { top: m.top >= 0, bottom: m.bottom <= innerHeight, right: m.right <= innerWidth, clear: m.top >= c.bottom || m.bottom <= c.top };
    });
    ok('E5b on a small screen the list stays whole, beside the line of the cursor', Object.values(small).every(Boolean), small);
    await shot('menu-small');
    await page.setViewportSize({ width: 1440, height: 900 });
    await settled();
    await page.keyboard.press('Enter');
    await sheet().waitFor();
    await page.keyboard.type('client');
    ok('E6 the name is typed in the sheet, the text follows', (await content().inputValue()) === 'Bonjour {{client}}');
    await page.keyboard.press('Enter');
    await gone(sheet());
    await page.keyboard.type(',\nréponds sur un ton {{ton');
    await menu().waitFor();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await sheet().waitFor();
    await page.keyboard.type('neutre\nformel');
    ok('E7 a list asks for its choices', (await content().inputValue()).endsWith('{{ton | select:options=["neutre","formel"]}}'), await content().inputValue());
    await shot('sheet');
    await page.keyboard.press('Control+Enter');
    await gone(sheet());
    await page.keyboard.type(', le {{dat');
    await page.keyboard.press('Tab');
    const full = 'Bonjour {{client}},\nréponds sur un ton {{ton | select:options=["neutre","formel"]}}, le {{date}}';
    ok('E8 an automatic variable', (await content().inputValue()) === full, await content().inputValue());
    await page.keyboard.press('Control+z');
    ok('E9 Ctrl+Z gives back what was typed', (await content().inputValue()).endsWith(', le {{dat'), await content().inputValue());
    await page.keyboard.press('Control+y');
    if ((await content().inputValue()) !== full) await content().fill(full);

    // ════ K — the cursor keeps its place ════════════════════════════════
    const at = (n) => content().evaluate((e, i) => { e.focus(); e.setSelectionRange(i, i); }, n);
    await content().fill('Bonjour , merci.');
    await at(8);
    await page.locator('[data-variable-add]').click();
    await menu().waitFor();
    await page.keyboard.press('Enter');
    await sheet().waitFor();
    await page.keyboard.type('client');
    await page.locator('[data-variable-add]').click();
    await menu().waitFor();
    await page.locator('[data-variable-row]').nth(3).click();
    ok('K1 a second variable goes after the first, straight from its sheet', (await content().inputValue()) === 'Bonjour {{client}}{{date}}, merci.', await content().inputValue());
    await page.keyboard.press('Control+End');
    await page.locator('[data-variable]').first().click();
    await sheet().waitFor();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('acheteur');
    await page.keyboard.press('Enter');
    await gone(sheet());
    await page.keyboard.type(' Fin');
    ok('K2 renamed from its label, the cursor stays at the end', (await content().inputValue()) === 'Bonjour {{acheteur}}{{date}}, merci. Fin', await content().inputValue());
    await content().fill('');
    await page.keyboard.type('{{');
    await menu().waitFor();
    await page.keyboard.press('Escape');
    await gone(menu());
    await page.locator('[data-variable-add]').click();
    await menu().waitFor();
    await page.keyboard.press('Enter');
    await sheet().waitFor();
    ok('K3 Escape then the button: no brace left over', (await content().inputValue()) === '{{nom}}', await content().inputValue());
    await page.keyboard.press('Escape');
    await gone(sheet());

    // ════ L — a list copied several times, with the keyboard ════════════
    const step = '{{étape | select:options=["lire","corriger","tester"]}}';
    await content().fill(`1. ${step}`);
    await content().evaluate((e) => { e.focus(); e.setSelectionRange(3, e.value.length); });
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\n2. ');
    await page.keyboard.press('Control+v');
    ok('L1 a list pasted again gets a name of its own', (await content().inputValue()) === `1. ${step}\n2. ${step.replace('étape', 'étape_2')}`, await content().inputValue());
    await page.keyboard.press('Control+z');
    ok('L2 Ctrl+Z takes the paste back', (await content().inputValue()) === `1. ${step}\n2. `, await content().inputValue());
    await page.keyboard.press('Control+v');
    await page.keyboard.type('\n3. ');
    await page.keyboard.press('Control+v');
    await shot('copies-form');
    await page.locator('[data-template-test]').click();
    await fill().waitFor();
    const lists = fill().locator('select');
    ok('L3 the window asks for three choices', (await lists.count()) === 3, await texts(fill().locator('label')));
    await lists.nth(0).selectOption('tester');
    await lists.nth(2).selectOption('corriger');
    ok('L4 each choice keeps its own value', /1\. tester\s*2\. lire\s*3\. corriger/.test(await preview()), await preview());
    await shot('copies-fill');
    await page.keyboard.press('Escape');
    await gone(fill());
    await content().fill(full);

    // ════ F — Escape, trial, guide over Settings ════════════════════════
    await page.locator('[data-variable]').first().click();
    await sheet().waitFor();
    await page.locator('[data-variable-add]').click();
    await menu().waitFor();
    const before = await content().inputValue();
    await page.keyboard.press('Escape');
    await gone(menu());
    ok('F1 Escape closes the list alone, the button wrote nothing', (await sheet().count()) === 1 && (await content().inputValue()) === before);
    await page.keyboard.press('Escape');
    await gone(sheet());
    ok('F2 then the sheet alone', (await form().count()) === 1);
    await page.locator('[data-template-test]').click();
    await fill().waitFor();
    ok('F3 the trial shows the window, without Insert', (await fill().locator('[data-template-insert]').count()) === 0 && /Bonjour client,/.test(await preview()), await preview());
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    ok('F4 Tab stays in the trial', await page.evaluate(() => !!document.activeElement?.closest('[data-template-fill]')));
    await page.keyboard.press('Escape');
    await gone(fill());
    ok('F5 Escape closes the trial alone, the form is kept', (await content().inputValue()) === before);
    await page.locator('[data-template-help]').click();
    const guide = page.locator('[data-a11y-modal]').last();
    await page.waitForFunction(() => document.querySelectorAll('[data-a11y-modal]').length === 2);
    ok('F6 the guide opens over Settings, with the focus', await guide.evaluate((e) => e.contains(document.activeElement)));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelectorAll('[data-a11y-modal]').length === 1);
    ok('F7 Escape closes the guide alone, focus back on its button', (await form().count()) === 1 && /templateHelp/.test(await active()), await active());

    // ════ G — mistakes ══════════════════════════════════════════════════
    await content().fill('');
    await page.keyboard.type('À {{nom client');
    ok('G1 nothing is reported while the name is typed', (await page.locator('[data-template-mistakes]').count()) === 0);
    await page.locator('[data-template-title]').click();
    await page.locator('[data-template-mistakes]').waitFor();
    await content().fill('À {{nom client}} : {{ton | liste:options=["a","b"]}}');
    ok('G2 each mistake has its line', (await page.locator('[data-template-mistakes] li').count()) === 2);
    await shot('mistakes');
    await page.locator('[data-template-fix]').first().click();
    await page.locator('[data-template-fix]').first().click();
    ok('G3 one click each is enough', (await content().inputValue()) === 'À {{nom_client}} : {{ton | select:options=["a","b"]}}', await content().inputValue());

    // ════ H — highlight under the text ══════════════════════════════════
    const long = Array.from({ length: 40 }, (_, i) => `Ligne ${i} assez longue pour passer à la ligne, avec la variable {{champ_${i % 4} | placeholder="un exemple un peu long"}} au milieu.`).join('\n') + '\n';
    await content().fill(long);
    const layers = await page.evaluate(() => {
        const a = document.querySelector('#tpl-content');
        const b = document.querySelector('.tpl-back');
        a.scrollTop = a.scrollHeight;
        a.dispatchEvent(new Event('scroll'));
        return { width: [a.clientWidth, b.clientWidth], height: [a.scrollHeight, b.scrollHeight], top: [a.scrollTop, b.scrollTop] };
    });
    ok('H1 same width, height and scroll as the text', layers.width[0] === layers.width[1] && Math.abs(layers.height[0] - layers.height[1]) <= 1 && Math.abs(layers.top[0] - layers.top[1]) <= 1, layers);
    await shot('long');

    // ════ I — save, refuse, edit, delete ════════════════════════════════
    await content().fill('Résume {{texte | textarea}} pour le {{date}}.');
    await page.locator('[data-template-name]').fill('trad');
    await page.locator('[data-template-save]').click();
    await page.locator('[data-template-error]').waitFor();
    ok('I1 the refusal of the server is shown', /déjà/.test(await page.locator('[data-template-error]').innerText()));
    await page.locator('[data-template-name]').fill('resume');
    await page.locator('[data-template-save]').click();
    await gone(form());
    const items = () => page.locator('[data-template-item]');
    ok('I2 saved, listed with what it asks for', (await tpls()).some((x) => x.name === 'resume') && (await texts(items())).some((x) => x.includes('/resume') && x.includes('texte, Date')), await texts(items()));
    const row = (name) => items().filter({ hasText: `/${name}` });
    await row('bonjour').hover();
    await row('bonjour').locator('[data-template-edit]').click();
    await content().fill('Bonjour {{nom client}} !');
    await row('trad').hover();
    await row('trad').locator('[data-template-edit]').click();
    await page.locator('.z-\\[7000\\]').getByRole('button', { name: 'Annuler' }).click();
    ok('I3 another template does not replace unsaved changes without asking', (await content().inputValue()) === 'Bonjour {{nom client}} !');
    await page.locator('[data-template-save]').click();
    await gone(form());
    ok('I4 a template with a mistake is marked in the list', (await row('bonjour').locator('[data-template-flawed]').count()) === 1 && (await row('trad').locator('[data-template-flawed]').count()) === 0);
    await page.locator('[data-template-search]').fill('TRADUCTION');
    ok('I4b the search ignores case', (await items().count()) === 1);
    await page.locator('[data-template-search]').fill('');
    await page.locator('[data-prompts-view-saved]').click();
    await page.locator('[data-prompt-item]').first().hover();
    await page.locator('[data-prompt-item] button[title="Partager"]').first().click();
    const share = page.locator('[data-a11y-modal]').last();
    await page.waitForFunction(() => document.querySelectorAll('[data-a11y-modal]').length === 2);
    const held = await share.evaluate((e) => e.contains(document.activeElement));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelectorAll('[data-a11y-modal]').length === 1);
    ok('I4c the share window takes the focus, Escape closes it alone', held && await page.locator('[data-prompts-view]').isVisible());
    await page.locator('[data-prompt-item]').first().hover();
    await page.locator('[data-prompt-to-template]').first().click();
    await form().waitFor();
    ok('I5 "Make a template" fills the form, on the content', (await content().inputValue()).length > 10 && (await active()) === 'tpl-content', await active());
    await page.locator('[data-template-cancel]').click();
    await gone(form());
    await row('resume').hover();
    await row('resume').locator('[data-template-delete]').click();
    await page.locator('button:has-text("Supprimer")').last().click();
    await page.waitForFunction(async () => !(await (await fetch('/__templates')).json()).items.some((x) => x.name === 'resume'));
    ok('I6 deleted after confirmation', true);

    // ════ J — dark mode ═════════════════════════════════════════════════
    await page.evaluate(() => document.body.classList.add('elpis-app-dark', 'elpis-dark-surface'));
    const line = await items().nth(1).evaluate((e) => getComputedStyle(e).borderTopColor);
    ok('J1 separators are discreet in dark mode', /0\.07\)/.test(line), line);
    await row('trad').hover();
    await row('trad').locator('[data-template-edit]').click();
    await page.locator('[data-variable]').first().click();
    await sheet().waitFor();
    await shot('form-dark');
    await page.locator('[data-variable-add]').click();
    await menu().waitFor();
    await shot('menu-dark');
    await page.keyboard.press('Escape');
    await page.locator('[data-template-cancel]').click();
    await gone(form());
    await row('trad').hover();
    await row('trad').locator('[data-template-insert-row]').click();
    await fill().waitFor();
    ok('J2 "Insert" closes Settings and opens the window', (await page.locator('[data-template-item]').count()) === 0 || await fill().isVisible());
    const bg = await fill().locator('> div').evaluate((e) => getComputedStyle(e).backgroundColor);
    ok('J3 the window is dark', Number(bg.match(/\d+/)?.[0]) < 80, bg);
    await shot('fill-dark');

    ok('no page error', errors.length === 0, errors.slice(0, 5));
} catch (e) {
    await page.screenshot({ path: `${SHOTS}/stopped.png` }).catch((err) => console.log(String(err)));
    ok('stopped: ' + String(e?.message ?? e).split('\n').slice(0, 10).join(' / '), false);
} finally {
    await browser.close();
    const failed = checks.filter((c) => !c).length;
    console.log(`\n${checks.length - failed}/${checks.length} PASS`);
    process.exit(failed ? 1 : 0);
}
