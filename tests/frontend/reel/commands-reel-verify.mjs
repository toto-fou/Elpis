// SPDX-License-Identifier: MIT
/** tests/frontend/reel/commands-reel-verify.mjs — composer "/" menu against the real core: skills, own and shared prompts and secrets read from it, plan mode and sub-agents saved by it, text sent to the engine as typed, plan mode sealed when the chat is created then given back by the core */
// Usage: ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=…] node tests/frontend/reel/commands-reel-verify.mjs
import { demarrerCoreReel, lancerNavigateur, contexteConnecte, attendreMontage, verifications, Client, apparait } from '../lib/core-reel.mjs';

const STREAMING = 'button[title="Arrêter la génération"]';
const v = verifications('commands-reel');
const core = await demarrerCoreReel({ tokParS: 200 });
const browser = await lancerNavigateur();
try {
    const alice = new Client(core.urlMain);
    await alice.req('POST', '/api/login-lite', core.comptes.user);
    await alice.req('POST', '/api/prompts', { title: 'Résumé de réunion', content: 'Fais un résumé structuré de la réunion : décisions, actions, échéances.' });
    await alice.req('POST', '/api/secrets', { kind: 'web-login', name: 'intranet-rh', scope: { origins: ['https://rh.example.lan'] }, username: 'alice', value: 'vault-value' });
    const admin = new Client(core.urlMain);
    await admin.req('POST', '/api/login-lite', core.comptes.admin);
    const { id: promptId } = await admin.req('POST', '/api/prompts', { title: 'Checklist de mise en production', content: 'Vérifie sauvegardes, migrations et retour arrière.' });
    const adminConsole = new Client(core.urlAdmin);
    await adminConsole.req('POST', '/api/login-lite', core.comptes.admin);
    const accounts = await adminConsole.req('GET', '/api/admin/users-with-groups');
    const aliceId = ((accounts.items || accounts.users || accounts) || []).find((u) => u.username === 'alice')?.id;
    await admin.req('POST', '/api/prompts/share', { prompt_id: promptId, user_ids: [aliceId] });
    const skill = (await alice.req('GET', '/api/skills')).skills?.[0]?.name;

    const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    const requests = [];
    page.on('request', (r) => { if (r.method() !== 'GET') requests.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() }); });
    const sent = (pattern) => requests.filter((r) => pattern.test(r.path));
    const rows = page.locator('#slash-list li[data-slash-row]');
    const level = () => page.locator('[data-slash-level]').getAttribute('data-slash-level', { timeout: 3000 }).catch(() => null);
    const box = page.locator('.elpis-compose-col textarea').last();
    const texts = async () => (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    const press = async (key) => { await page.keyboard.press(key); await page.waitForTimeout(500); };
    const type = async (text) => { await box.fill(''); await box.click(); await page.keyboard.type(text, { delay: 12 }); await page.waitForTimeout(250); };
    const streamed = async () => {
        await page.waitForSelector(STREAMING, { timeout: 10000 }).catch(() => {});
        await page.waitForSelector(STREAMING, { state: 'detached', timeout: 20000 }).catch(() => {});
        await page.waitForTimeout(500);
    };
    await page.goto(core.urlMain + '/');
    await attendreMontage(page);
    const chat = core.chats[0];
    await page.locator('[data-chat-row]', { hasText: chat.titre }).first().click();
    await page.waitForFunction((t) => document.body.innerText.includes(t), `${chat.titre} : question 1`, { timeout: 15000 }).catch(() => {});
    const saved = () => alice.req('GET', `/api/saved/chats/${chat.id}`);

    // ── Lists read from the core
    if (skill) {
        await type('/' + skill);
        v.ok(`a skill of the core is found without its command (${skill})`, (await level()) === 'commands' && (await texts())[0]?.startsWith(skill), (await texts()).join(' | '));
        await press('Enter');
        v.ok('and pinned', await apparait(page.locator('.elpis-compose-card').getByText(skill)) && (await box.inputValue()) === '');
    }
    await type('/prompt ');
    const prompts = await texts();
    v.ok('/prompt: own prompts and received ones', (await level()) === 'prompt' && prompts.some((t) => t.includes('Résumé de réunion')) && prompts.some((t) => /Checklist de mise en production.*partagé/.test(t)), prompts.join(' | '));
    await rows.filter({ hasText: 'Résumé de réunion' }).click();
    v.ok('the chosen one is inserted, not sent', (await box.inputValue()).startsWith('Fais un résumé structuré') && !sent(/stream3/).length, await box.inputValue());
    await type('/se');
    await press('Enter');
    await press('Enter');
    v.ok('/secret: attached by the core, shown as a chip, the list closed', await apparait(page.getByText('secret:intranet-rh')) && (await saved()).secrets?.length === 1 && (await level()) === null, (await texts()).join(' | '));

    // ── Settings and plan mode saved by the core, without a call to the engine
    const calls = core.llm.completions().length;
    const agents = async () => !!(await alice.req('GET', '/api/settings')).agents_enabled;
    const before = await agents();
    await type('/agents');
    await press('Enter');
    v.ok('/agents switches the setting', (await agents()) === !before);
    await type('/plan');
    await press('Enter');
    v.ok('/plan: one request, mode saved, text consumed, chip shown', sent(/\/plan-mode$/).length === 1 && (await saved()).plan_mode === true && (await box.inputValue()) === '' && await page.locator('[data-plan-chip]').count() === 1);
    await page.locator('[data-plan-chip] button[aria-label="Désactiver le mode plan"]').click();
    await page.waitForTimeout(700);
    v.ok('the chip switches it off', (await saved()).plan_mode === false && await page.locator('[data-plan-chip]').count() === 0);
    v.ok('no call to the engine', core.llm.completions().length === calls && !sent(/stream3/).length);

    // ── Text that is no command: leaves as typed
    core.llm.scripter('Je ne connais pas cette commande, REPONSE-ZZZ.');
    await type('/zzz bonjour');
    await page.keyboard.press('Enter');
    await streamed();
    v.ok('an unknown command goes to the engine as typed', JSON.stringify(core.llm.completions().at(-1).corps.messages || []).includes('/zzz bonjour'));

    // ── New chat: armed without a call, sealed when it is created, given back by the core
    await type('/new');
    await press('Enter');
    const armed = requests.length;
    await type('/plan');
    await press('Enter');
    v.ok('new chat: plan mode armed without a request', requests.length === armed && await page.locator('[data-plan-chip]').count() === 1 && await apparait(page.getByText('Mode plan armé')));
    core.llm.scripter('## Plan\n1. Étape une\n2. Étape deux');
    await type('Prépare un plan de migration');
    await page.keyboard.press('Enter');
    await streamed();
    v.ok('the chat is created in plan mode', sent(/\/api\/saved\/chats\/new$/).at(-1)?.body.plan_mode === true);
    v.ok('plan given: the core switches the mode off, the chip goes', await page.locator('[data-plan-chip]').count() === 0 && await apparait(page.getByText('Plan rendu')) && sent(/\/plan-mode$/).length === 2);
    v.ok('no error in the page', errors.length === 0, errors.join(' | '));
} finally {
    await browser.close();
    await core.arreter();
}
process.exit(v.bilan());
