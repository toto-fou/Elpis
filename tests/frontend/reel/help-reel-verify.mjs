// SPDX-License-Identifier: MIT
/** tests/frontend/reel/help-reel-verify.mjs — help window against the real TS core, in each language of the guide: contents, section of the current screen, search, clips of that language with full animations (they play alone on screen) and reduced ones (on click); on the console, administration guide opened at the chapter of the page. */
// Recipe: ELPIS_NODE_MODULES=…/services/browser/node_modules node tests/frontend/reel/help-reel-verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { GUIDE_LANGUAGES, inLanguage } from '../clips/lib/recording.mjs';
import { Client, DEPOT, attendreMontage, contexteConnecte, demarrerCoreReel, lancerNavigateur, verifications } from '../lib/core-reel.mjs';

const checks = verifications('help-reel');
const BODY_TITLE = '[role=dialog] .markdown-body h2';
const ENTRY = '[data-aide-entree]';

/** Level 2 headings of a guide in a language, in order: one section each. */
function headings(lang, file = 'user-guide.md') {
    const guide = fs.readFileSync(path.join(DEPOT, 'docs', lang === 'en' ? '' : lang, file), 'utf8');
    return [...guide.matchAll(/^## (.+)\n(?:<!-- help: ([a-z-]+) -->)?/gm)].map((m) => ({ title: m[1].replace(/[*`]/g, ''), key: m[2] ?? '' }));
}

const clipState = (page) => page.evaluate(() => {
    const figure = document.querySelector('figure.aide-clip');
    const video = figure?.querySelector('video');
    return video && { src: video.getAttribute('src'), paused: video.paused, time: video.currentTime, width: video.videoWidth, pressed: figure.querySelector('button').getAttribute('aria-pressed') };
});

const core = await demarrerCoreReel({ tokParS: 80 });
const account = new Client(core.urlMain);
await account.req('POST', '/api/login-lite', core.comptes.user);
const browser = await lancerNavigateur();
try {
    for (const lang of GUIDE_LANGUAGES) for (const motion of ['no-preference', 'reduce']) {
        console.log(`— ${lang}, animations: ${motion}`);
        const ok = (name, cond, detail = '') => checks.ok(`${lang} · ${name}`, cond, String(detail).slice(0, 300));
        const { t } = inLanguage(lang);
        const expected = headings(lang);
        const titleOf = (key) => expected.find((h) => h.key === key).title;
        await account.req('PUT', '/api/settings', { ui_lang: lang });
        const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user, { viewport: { width: 1280, height: 800 }, reducedMotion: motion });
        const page = await ctx.newPage();
        const errors = [];
        const served = [];
        page.on('pageerror', (e) => errors.push(String(e.message)));
        page.on('response', (r) => { if (r.url().includes('/api/help/')) served.push(`${r.status()} ${new URL(r.url()).pathname}`); });
        const openHelp = async () => {
            await page.locator('text=alice').first().click();
            await page.locator(`[role=menuitem]:has-text("${t('chat:page.account_menu.help')}")`).click();
        };
        await page.goto(core.urlMain + '/');
        await attendreMontage(page);
        await openHelp();
        await page.waitForSelector(BODY_TITLE, { timeout: 15000 });
        const entries = (await page.locator(ENTRY).allTextContents()).map((x) => x.trim());
        ok('the contents list every heading of the guide', expected.every((h) => entries.includes(h.title)), `${entries.length} / ${expected.length}`);
        const adminTitles = headings(lang, 'admin-guide.md').map((h) => h.title);
        ok('an ordinary account gets nothing of the administration guide', adminTitles.length > 10 && !adminTitles.some((title) => entries.includes(title)), entries.length);
        ok('from the home page, help opens on its first section', (await page.locator(BODY_TITLE).first().textContent()) === expected[0].title, await page.locator(BODY_TITLE).first().textContent());
        await page.locator(ENTRY, { hasText: titleOf('chat') }).first().click();
        await page.waitForSelector('figure.aide-clip video');
        await page.waitForTimeout(1800);
        const first = await clipState(page);
        if (motion === 'no-preference') ok('the first clip plays alone', first && !first.paused && first.time > 0.3 && first.pressed === 'true', JSON.stringify(first));
        else {
            ok('the first clip waits, its first picture loaded', first && first.paused && first.width > 0, JSON.stringify(first));
            await page.locator('figure.aide-clip button').first().click();
            await page.waitForTimeout(1000);
            const clicked = await clipState(page);
            ok('a click starts it', clicked && !clicked.paused && clicked.time > 0.2, JSON.stringify(clicked));
        }
        ok('the clips are those of the language', first?.src?.startsWith(`/api/help/media/${lang}/`), first?.src);
        const clips = await page.locator('figure.aide-clip').count();
        ok('the clips of the section are there', clips >= 5, clips);
        await page.locator('[data-aide-recherche]').fill('questionnaire');
        await page.waitForTimeout(300);
        const found = await page.locator(ENTRY).count();
        ok('the search filters the contents', found > 0 && found < entries.length, found);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await page.locator('aside >> text=Routines').first().click();
        await page.waitForTimeout(600);
        await openHelp();
        await page.waitForFunction(([sel, title]) => document.querySelector(sel)?.textContent === title, [BODY_TITLE, titleOf('routines')], { timeout: 8000 }).catch(() => {});
        ok('from the Routines page, help opens on its section', (await page.locator(BODY_TITLE).first().textContent()) === titleOf('routines'), await page.locator(BODY_TITLE).first().textContent());
        ok('guide and clips served', served.some((m) => m.startsWith('200 /api/help/readme')) && served.filter((m) => m.includes('/media/')).every((m) => /^(200|206|304) /.test(m)), served.slice(0, 6).join(' | '));
        if (motion === 'reduce') {
            const admin = new Client(core.urlAdmin);
            await admin.req('POST', '/api/login-lite', core.comptes.admin);
            await admin.req('PUT', '/api/settings', { ui_lang: lang });
            const adminCtx = await contexteConnecte(browser, core.urlAdmin, core.comptes.admin, { viewport: { width: 1280, height: 800 }, reducedMotion: motion });
            const adminPage = await adminCtx.newPage();
            adminPage.on('pageerror', (e) => errors.push(String(e.message)));
            await adminPage.goto(core.urlAdmin + '/#groups');
            await adminPage.locator('[data-adm-help]', { hasText: t('admin:shell.help') }).click();
            await adminPage.waitForSelector(BODY_TITLE, { timeout: 15000 });
            const seen = (await adminPage.locator(ENTRY).allTextContents()).map((x) => x.trim());
            ok('the console shows the administration guide only', JSON.stringify(seen) === JSON.stringify(adminTitles), seen.length);
            const chapter = await adminPage.locator(BODY_TITLE).first().textContent();
            ok('it opens at the chapter of the page', chapter === headings(lang, 'admin-guide.md').find((h) => h.key === 'admin-accounts').title, chapter);
            const clip = await adminPage.waitForFunction(() => document.querySelector('figure.aide-clip video')?.videoWidth > 0, null, { timeout: 8000 }).then(() => true, () => false);
            ok('its clips are served by the console', clip);
            if (process.env.ELPIS_REEL_SHOT) await adminPage.screenshot({ path: `${process.env.ELPIS_REEL_SHOT}-${lang}.png` });
            await adminPage.keyboard.press('Escape');
            ok('Escape closes it', await adminPage.waitForSelector(BODY_TITLE, { state: 'detached', timeout: 3000 }).then(() => true, () => false));
            if (process.env.ELPIS_REEL_SHOT) await adminPage.screenshot({ path: `${process.env.ELPIS_REEL_SHOT}-${lang}-menu.png` });
            await adminCtx.close();
        }
        ok('no JS error', errors.length === 0, errors.join(' | '));
        await ctx.close();
    }
} finally { await browser.close(); await core.arreter(); }
process.exit(checks.bilan());
