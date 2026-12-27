// SPDX-License-Identifier: MIT
/** tests/frontend/reel/enforced-skin-reel-verify.mjs — a skin enforced from the console, against the real TS core: sign-in page, account, settings and console follow it before the first paint; the account's own skin comes back when it is turned off. */
// Run: [SHOTS_DIR=…] node tests/frontend/reel/enforced-skin-reel-verify.mjs
import { demarrerCoreReel, lancerNavigateur, contexteConnecte, attendreMontage, verifications, Client } from '../lib/core-reel.mjs';

const v = verifications('enforced-skin-reel');
const SHOTS = process.env.SHOTS_DIR;
const core = await demarrerCoreReel();
const nav = await lancerNavigateur();

try {
    const problems = [];
    const watch = (page) => {
        page.on('pageerror', (e) => problems.push(String(e.message || e)));
        page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
        return page;
    };
    const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
    // The skin of the body before the application starts, then once it is mounted.
    const skins = async (page, url) => {
        const read = () => page.evaluate(() => [...document.body.classList].filter((c) => c.startsWith('elpis-skin-')).join());
        await page.goto(url, { waitUntil: 'commit' });
        await page.waitForFunction(() => document.body?.className.includes('antialiased'));
        const first = await read();
        await attendreMontage(page);
        await page.waitForTimeout(500);
        return [first, await read()];
    };
    const same = (got, id) => got.every((c) => c === `elpis-skin-${id}`);
    const visitor = async () => {
        const ctx = await nav.newContext({ viewport: { width: 1440, height: 900 } });
        const page = watch(await ctx.newPage());
        const got = await skins(page, core.urlMain + '/');
        await page.locator('#login-identifiant').waitFor();
        return { got, page, close: () => ctx.close() };
    };

    const api = new Client(core.urlMain);
    await api.req('POST', '/api/login-lite', core.comptes.user);
    await api.req('PUT', '/api/settings', { skin: 'elpis', skin_palette: 'argile' });
    const account = await contexteConnecte(nav, core.urlMain, core.comptes.user);
    const page = watch(await account.newPage());
    const own = await skins(page, core.urlMain + '/');
    v.ok('before: the account has the skin it chose', same(own, 'elpis') || own[1] === 'elpis-skin-elpis', own.join(' → '));

    // ════ The console: default skin, then the switch ════
    const consoleCtx = await contexteConnecte(nav, core.urlAdmin, core.comptes.admin);
    const admin = watch(await consoleCtx.newPage());
    await admin.goto(core.urlAdmin + '/');
    await attendreMontage(admin);
    await admin.evaluate(() => fetch('/api/admin/skins', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"default":"veilleuse"}' }));
    const first = await visitor();
    v.ok('a browser that never signed in shows the default skin, before the application starts', same(first.got, 'veilleuse'), first.got.join(' → '));
    await first.close();
    await admin.goto(core.urlAdmin + '/#apparence');
    await attendreMontage(admin);
    if (!(await admin.locator('#skins-enforced').count())) await admin.locator('.adm-nav button, .adm-nav a').filter({ hasText: 'Apparence' }).first().click();
    const toggle = admin.locator('#skins-enforced');
    await toggle.waitFor({ state: 'attached', timeout: 15000 });
    await shot(admin, 'console-libre');
    const actives = () => admin.locator('.adm-table input[type="checkbox"]').evaluateAll((l) => l.filter((i) => !i.disabled).length);
    v.ok('console: the other skins can be turned on and off', (await actives()) > 3);
    const written = admin.waitForResponse((r) => r.url().endsWith('/api/admin/skins') && r.request().method() === 'PUT');
    await admin.locator('label:has(#skins-enforced), #skins-enforced').first().click();
    v.ok('console: the switch is saved', (await written).ok());
    await admin.waitForFunction(() => document.body.classList.contains('elpis-skin-veilleuse'));
    v.ok('console: it takes the enforced skin at once', true);
    v.ok('console: no skin can be turned on or off any more', (await actives()) === 0);
    await admin.waitForTimeout(400);
    await shot(admin, 'console-impose');

    // ════ The account ════
    const got = await skins(page, core.urlMain + '/');
    v.ok('the account gets the enforced skin before the application starts, whatever its browser kept', same(got, 'veilleuse'), got.join(' → '));
    v.ok('no palette of the former skin', !(await page.evaluate(() => document.body.className.includes('elpis-palette-'))));
    await page.locator('button[title="Paramètres"]:visible').first().click();
    await page.locator('[data-rail-parametres] button:has-text("Apparence")').first().click();
    const line = page.locator('[data-skin-enforced]');
    await line.waitFor({ timeout: 10000 });
    v.ok('settings: the name of the skin and who set it, no list', /Veilleuse/.test(await line.innerText()) && (await page.locator('#set-skin').count()) === 0, await line.innerText());
    v.ok('settings: no personal skins', (await page.getByText('Mes habillages').count()) === 0);
    await page.locator('[role="radiogroup"] button:has-text("Clair")').first().click();
    await page.waitForFunction(() => !document.body.classList.contains('elpis-app-dark'));
    await page.waitForTimeout(400);
    await shot(page, 'parametres-impose');
    await page.locator('[role="radiogroup"] button:has-text("Sombre")').first().click();
    await page.waitForFunction(() => document.body.classList.contains('elpis-app-dark'));
    let dark = false;
    for (let i = 0; i < 40 && !dark; i++) {
        dark = (await api.req('GET', '/api/settings')).dark_mode === true;
        if (!dark) await page.waitForTimeout(150);
    }
    v.ok('the mode stays the choice of the account', dark);
    const second = await visitor();
    v.ok('the sign-in page has the enforced skin', same(second.got, 'veilleuse'), second.got.join(' → '));
    await shot(second.page, 'connexion-impose');
    await second.close();

    // ════ Turned off ════
    await admin.locator('label:has(#skins-enforced), #skins-enforced').first().click();
    await admin.waitForFunction(() => !document.querySelector('.adm-table tbody tr:nth-child(4) input[type="checkbox"]')?.disabled);
    const back = await skins(page, core.urlMain + '/');
    const palette = await page.evaluate(() => document.body.classList.contains('elpis-palette-argile'));
    v.ok('turned off: the account finds its own skin and palette again', back[1] === 'elpis-skin-elpis' && palette, back.join(' → '));
    v.ok(`no page error, no CSP violation (${problems.length})`, problems.length === 0, problems.slice(0, 3).join(' | '));
    await consoleCtx.close();
    await account.close();
} catch (e) {
    v.ok(`exception: ${e?.stack || e}`, false);
} finally {
    await nav.close();
    await core.arreter();
}
process.exit(v.bilan());
