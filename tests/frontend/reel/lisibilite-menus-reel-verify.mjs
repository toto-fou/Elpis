// SPDX-License-Identifier: MIT
/** tests/frontend/reel/lisibilite-menus-reel-verify.mjs — readable menus on the real core, for each skin and mode: every visible text of an open menu (models in every state and connectors, « + », chat, account, notifications, MCP panel, Settings) reaches 4.5:1 on its actual background (3:1 for large text); in dark mode, native lists open dark. */
// Run: ELPIS_NODE_MODULES=…/services/browser/node_modules [SKINS=veilleuse,terminal] node tests/frontend/reel/lisibilite-menus-reel-verify.mjs
import { demarrerCoreReel, lancerNavigateur, contexteConnecte, attendreMontage, verifications, Client } from '../lib/core-reel.mjs';
import { demarrerFauxMoteur } from '../lib/faux-moteurs.mjs';

const v = verifications('lisibilite-menus-reel');
const SKINS = (process.env.SKINS ?? ',alize,veilleuse,terminal').split(',');

// Visible texts under a menu whose real contrast (composed background, opacities included) is below the threshold.
const UNREADABLE = (selector) => {
    // Read through a canvas: `color-mix()` gives `color(srgb …)`, which bare numbers would take for black.
    const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = c; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
    const over = (top, bottom) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1); };
    const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((x) => { const y = x / 255; return y <= 0.03928 ? y / 12.92 : ((y + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    // Actual background: those of the ancestors, from the farthest to the nearest, over the one of the page.
    const background = (el) => {
        const layers = [];
        for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 1) break; }
        let f = rgba(getComputedStyle(document.documentElement).backgroundColor);
        if (f[3] < 1) f = over(f, rgba(getComputedStyle(document.body).backgroundColor)[3] ? rgba(getComputedStyle(document.body).backgroundColor) : [255, 255, 255, 1]);
        for (const c of layers.reverse()) f = over(c, f);
        return f;
    };
    const opacity = (el) => { let o = 1; for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
    const roots = [...document.querySelectorAll(selector)].filter((r) => r.getClientRects().length);
    const found = [];
    for (const root of roots) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const el = n.parentElement;
            if (!n.textContent.trim() || !el || el.closest('[aria-hidden="true"]')) continue;
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') continue;
            if (el.closest('input, textarea, select, option, :disabled, [aria-disabled="true"]') || opacity(el) < 0.05) continue;
            const f = background(el);
            const t = over([...rgba(cs.color).slice(0, 3), rgba(cs.color)[3] * opacity(el)], f);
            const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
            const q = ratio(t, f);
            if (q < (large ? 3 : 4.5)) found.push(`« ${n.textContent.trim().slice(0, 28)} » ${q.toFixed(2)}:1`);
        }
    }
    return { roots: roots.length, unreadable: [...new Set(found)] };
};

const MODELS = [
    { id: 'qwen3-coder-30b', gabarit: '', statut: 'unloaded' },
    { id: 'gemma-3-27b', gabarit: '', statut: 'loading' },
    { id: 'mistral-small-24b', gabarit: '', statut: 'failed' },
];

const core = await demarrerCoreReel({ llm: { autres: MODELS } });
const browser = await lancerNavigateur();
// Two connectors, as on a real instance: one answers, the other is down (« hors ligne » group and « Réessayer »).
const lab = await demarrerFauxMoteur({ type: 'sglang', contexte: 16384, modele: 'Qwen/Qwen3-4B' });
try {
    const adminApi = new Client(core.urlAdmin);
    await adminApi.req('POST', '/api/login-lite', core.comptes.admin);
    await adminApi.req('POST', '/api/admin/llm/connectors', { provider_type: 'sglang', base_url: `${lab.url}/v1`, label: 'Lab SGLang' });
    await adminApi.req('POST', '/api/admin/llm/connectors', { provider_type: 'vllm', base_url: 'http://127.0.0.1:9/v1', label: 'Server down' });
    const api = new Client(core.urlMain);
    await api.req('POST', '/api/login-lite', core.comptes.user);
    for (const skin of SKINS) for (const dark of [false, true]) {
        const name = `${skin || 'slate'} ${dark ? 'dark' : 'light'}`;
        await api.req('PUT', '/api/settings', { skin, dark_mode: dark, dark_mode_auto: false });
        const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user, { viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await page.addInitScript({ path: new URL('../lib/acces-racine.js', import.meta.url).pathname });
        await page.goto(core.urlMain + '/');
        await attendreMontage(page);
        await page.locator('[data-chat-row]', { hasText: core.chats[1].titre }).first().click();
        await page.waitForTimeout(900);
        const MENUS = [
            ['model list', () => page.locator('.elpis-compose-card [data-menu-modele] > button').first().click(), '[data-menu-modele] [role="menu"], [data-menu-modele] .absolute'],
            ['« + » menu of the composer', () => page.locator('button[aria-label="Plus d\'actions"]').locator('visible=true').first().click(), 'main [role="menu"]'],
            ['chat menu', () => page.locator('button[aria-label="Conversation"]').locator('visible=true').first().click(), 'header [role="menu"]'],
            ['account menu', () => page.locator('aside .elpis-rail-foot button').first().click(), '[role="menu"]'],
            ['notifications', () => page.locator('aside .elpis-rail-foot :is(button[title="Notifications"], button[aria-label="Notifications"])').first().click(), '.elpis-notif-pop'],
            ['MCP panel', () => page.evaluate(() => { window.__racine().showMcpPanel = true; }), '.elpis-panel'],
            ['Settings', () => page.locator('button[title="Paramètres"]:visible').first().click(), 'div[aria-label="Paramètres"]'],
        ];
        for (const [menu, open, selector] of MENUS) {
            await Promise.race([open(), new Promise((ok) => setTimeout(ok, 6000))]).catch(() => {});
            await page.waitForTimeout(menu === 'model list' ? 1500 : 500);
            if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/${name.replace(' ', '-')}-${menu.replace(/[^a-z]+/gi, '-')}.png` });
            const r = await page.evaluate(UNREADABLE, selector);
            v.ok(`${name}: ${menu} readable`, r.roots > 0 && r.unreadable.length === 0, r.roots ? r.unreadable.slice(0, 5).join(' ; ') : 'menu not found');
            if (menu === 'Settings' && dark) {
                await page.locator('div[aria-label="Paramètres"] nav button:has-text("Apparence")').first().click().catch(() => {});
                await page.waitForTimeout(400);
                const lists = await page.evaluate(() => [...document.querySelectorAll('div[aria-label="Paramètres"] select')].map((l) => [getComputedStyle(l).colorScheme, getComputedStyle(l.options[0] ?? l).backgroundColor]));
                v.ok(`${name}: native lists open dark, options on the background of the theme`, lists.length > 0 && lists.every(([scheme, background]) => scheme === 'dark' && !/rgba\(0, 0, 0, 0\)/.test(background)), JSON.stringify(lists));
            }
            await page.keyboard.press('Escape');
            await page.evaluate(() => { window.__racine().showMcpPanel = false; });
            await page.mouse.click(900, 140);
            await page.waitForTimeout(300);
        }
        await ctx.close();
    }
} finally {
    await browser.close();
    await lab.arreter?.();
    await core.arreter();
}
process.exit(v.bilan());
