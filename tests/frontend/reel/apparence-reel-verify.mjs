// SPDX-License-Identifier: MIT
/** tests/frontend/reel/apparence-reel-verify.mjs — skins et mode sombre contre le core TS réel : choix enregistrés par le core et réappliqués au chargement, classes du body, contrastes (rail, composeur, toast), jetons d'accent, balayage sombre d'une conversation riche (îlots clairs, contraste AA, coutures des blocs de code), console d'administration */
// Recette : ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=/opt/pw-browsers/chromium] node tests/frontend/reel/apparence-reel-verify.mjs
import fs from 'node:fs';
import { demarrerCoreReel, lancerNavigateur, contexteConnecte, attendreMontage, verifications, Client, DEPOT } from '../lib/core-reel.mjs';

const SKINS = JSON.parse(fs.readFileSync(`${DEPOT}/apps/frontend/css/skins/skins.json`, 'utf8')).skins.map((s) => ({ id: s.id || '', nom: s.id || 'ardoise', sombreDeBase: !!s.darkBase, actif: s.enabled_by_default !== false }));
const BALAYAGE = fs.readFileSync(`${DEPOT}/tests/frontend/darkmode-sweep.js`, 'utf8');
const RICHE = 'Voici un récapitulatif.\n\n| Colonne | Valeur |\n|---|---|\n| a | 1 |\n| b | 2 |\n\n> Une citation importante.\n\n```js\nconst somme = (a, b) => a + b;\nconsole.log(somme(1, 2));\n```\n\n```python\ndef carre(x):\n    return x * x\n```\n\nEt du `code en ligne`.';
// Sonde de contraste : luminance WCAG, composition alpha par canvas (robuste aux couleurs oklch/color-mix des skins).
const AUDIT = `(() => {
    const cx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = String(css || ''); cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const sur = (fg, bg) => fg[3] >= 1 ? fg.slice(0, 3) : [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const fond = (el) => { const pile = []; for (let n = el; n && n !== document.documentElement; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] > 0) { pile.push(c); if (c[3] >= 1) break; } }
        let out = (!pile.length || pile[pile.length - 1][3] < 1) ? rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3) : pile.pop().slice(0, 3);
        for (let i = pile.length - 1; i >= 0; i--) out = sur(pile[i], out); return out; };
    const jeton = (nom, hote) => { const p = document.createElement('div'); p.style.color = 'var(' + nom + ')'; p.style.display = 'none'; (hote || document.body).appendChild(p); const c = rgba(getComputedStyle(p).color); p.remove(); return c; };
    const pareil = (a, b) => a && b && [0, 1, 2].every((i) => Math.abs(a[i] - b[i]) <= 2);
    const contraste = (el, bg) => { const base = bg || fond(el.parentElement || el); return ratio(sur(rgba(getComputedStyle(el).color), base), base); };
    const out = { classes: [...document.body.classList] };
    const rail = document.querySelector('aside.elpis-slide-panel');
    if (rail) { const rb = jeton('--rail-bg', rail).slice(0, 3); const item = rail.querySelector('nav .elpis-rail-row > span'); const gear = rail.querySelector('button[title="Paramètres"]');
        out.rail = { texte: item ? contraste(item, rb) : null, icones: gear ? contraste(gear, rb) : null }; }
    const hote = document.createElement('div'); hote.className = 'bg-white';
    hote.innerHTML = '<span class="text-gray-800">g</span><div class="elpis-toast"><span>toast</span></div><button class="bg-blue-600">CTA</button>';
    document.body.appendChild(hote);
    out.gris = contraste(hote.querySelector('.text-gray-800'));
    const t = hote.querySelector('.elpis-toast');
    out.toast = { jeton: pareil(rgba(getComputedStyle(t).backgroundColor), jeton('--toast-bg')), contraste: ratio(rgba(getComputedStyle(t).color).slice(0, 3), rgba(getComputedStyle(t).backgroundColor).slice(0, 3)) };
    const cta = hote.querySelector('.bg-blue-600');
    out.accent = pareil(rgba(getComputedStyle(cta).backgroundColor), jeton('--accent')) && pareil(rgba(getComputedStyle(cta).color), jeton('--accent-fg'));
    hote.remove();
    const ta = document.querySelector('.elpis-compose-card textarea') || document.querySelector('textarea[placeholder]');
    if (ta) { const bg = fond(ta); out.composeur = { texte: contraste(ta, bg), indice: ratio(sur(rgba(getComputedStyle(ta, '::placeholder').color), bg), bg) }; }
    return out;
})()`;
const arrondi = (x) => (x == null ? 'n/a' : Math.round(x * 100) / 100);

const v = verifications('apparence-reel');
const core = await demarrerCoreReel();
const nav = await lancerNavigateur();
try {
    const api = new Client(core.urlMain);
    await api.req('POST', '/api/login-lite', core.comptes.user);
    const { id: riche } = await api.req('POST', '/api/saved/chats/new', {});
    await api.req('PUT', `/api/saved/chats/${riche}/save-messages`, { title: 'Conversation témoin', messages: [{ role: 'user', content: 'Montre-moi un peu de tout.' }, { role: 'assistant', content: RICHE }] });
    const ctx = await contexteConnecte(nav, core.urlMain, core.comptes.user);
    const page = await ctx.newPage();
    const erreurs = [];
    page.on('pageerror', (e) => erreurs.push(String(e.message || e)));
    const charger = async (url) => {
        await page.goto(url);
        await attendreMontage(page);
        await page.waitForTimeout(700);
    };
    const admin = new Client(core.urlAdmin);
    await admin.req('POST', '/api/login-lite', core.comptes.admin);

    // ── Skin livré désactivé : refusé tant que l'admin ne l'active pas ──
    for (const sk of SKINS.filter((x) => !x.actif)) {
        await api.req('PUT', '/api/settings', { skin: sk.id, dark_mode: false });
        await charger(core.urlMain + '/');
        const classes = await page.evaluate(() => [...document.body.classList]);
        v.ok(`${sk.nom} désactivé par défaut : non appliqué`, !classes.includes('elpis-skin-' + sk.id), classes.join(' '));
        await admin.req('PUT', '/api/admin/skins', { enabled: { [sk.id]: true } });
    }

    for (const sk of SKINS) {
        for (const sombre of [false, true]) {
            const tag = `${sk.nom}/${sombre ? 'sombre' : 'clair'}`;
            await api.req('PUT', '/api/settings', { skin: sk.id, dark_mode: sombre });
            await charger(core.urlMain + '/');
            const a = await page.evaluate(AUDIT);
            const marqueur = sombre || sk.sombreDeBase;
            v.ok(`${tag} — choix relu du core : classes du body`, (sk.id ? a.classes.includes('elpis-skin-' + sk.id) : !a.classes.some((c) => c.startsWith('elpis-skin-')))
                && a.classes.includes('elpis-app-dark') === sombre && a.classes.includes('elpis-dark-surface') === marqueur, a.classes.join(' '));
            v.ok(`${tag} — rail : texte ≥ 4,5 et icônes ≥ 3`, a.rail && a.rail.texte >= 4.5 && a.rail.icones >= 3, `${arrondi(a.rail && a.rail.texte)} / ${arrondi(a.rail && a.rail.icones)}`);
            v.ok(`${tag} — texte sur surface ≥ 4,5, composeur ≥ 4,5, indice ≥ 3`, a.gris >= 4.5 && a.composeur && a.composeur.texte >= 4.5 && a.composeur.indice >= 3,
                `${arrondi(a.gris)} / ${arrondi(a.composeur && a.composeur.texte)} / ${arrondi(a.composeur && a.composeur.indice)}`);
            v.ok(`${tag} — toast et remplissage d'accent sur les jetons du skin`, a.toast.jeton && a.toast.contraste >= 4.5 && a.accent, `${a.toast.jeton} ${arrondi(a.toast.contraste)} ${a.accent}`);
            if (!sombre) continue;
            await page.locator('[data-chat-row]', { hasText: 'Conversation témoin' }).first().click();
            await page.waitForFunction(() => !!document.querySelector('pre code.hljs span[class^="hljs-"]'), null, { timeout: 15000 }).catch(() => {});
            await page.waitForTimeout(500);
            const z = await page.evaluate(BALAYAGE);
            const ilots = Object.entries(z.light).filter(([, i]) => !i.accent);
            const ko = Object.entries(z.contrast);
            v.ok(`${tag} — conversation : page sombre, aucun îlot clair hors accent`, z.pageL < 0.30 && ilots.length === 0, `L=${z.pageL} ${ilots.map(([s, i]) => `${s} ${i.bg}`).join(' | ').slice(0, 200)}`);
            v.ok(`${tag} — conversation : tout le texte au-dessus du seuil AA`, ko.length === 0, ko.map(([s, i]) => `${s} ${i.ratio}/${i.need}`).join(' | ').slice(0, 200));
            v.ok(`${tag} — blocs de code sans couture (cadre = fond du code)`, z.seams.length > 0 && z.seams.every((s) => s.ecart_code === 0), JSON.stringify(z.seams).slice(0, 200));
        }
    }

    // ── Console d'administration : fond et rail sur les jetons du skin de l'admin ──
    const ctxAdmin = await contexteConnecte(nav, core.urlAdmin, core.comptes.admin);
    const pa = await ctxAdmin.newPage();
    pa.on('pageerror', (e) => erreurs.push(String(e.message || e)));
    for (const combo of [{ skin: 'elpis', sombre: false }, { skin: 'emeraude', sombre: false }, { skin: '', sombre: true }]) {
        const tag = `console ${combo.skin || 'ardoise'}/${combo.sombre ? 'sombre' : 'clair'}`;
        await admin.req('PUT', '/api/settings', { skin: combo.skin, dark_mode: combo.sombre });
        await pa.goto(core.urlAdmin + '/');
        await attendreMontage(pa);
        await pa.waitForTimeout(700);
        const a = await pa.evaluate(() => {
            const cx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
            const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = String(css || ''); cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
            const jeton = (nom, hote) => { const p = document.createElement('div'); p.style.color = 'var(' + nom + ')'; p.style.display = 'none'; (hote || document.body).appendChild(p); const c = rgba(getComputedStyle(p).color); p.remove(); return c; };
            const pareil = (x, y) => [0, 1, 2].every((i) => Math.abs(x[i] - y[i]) <= 2);
            const rail = document.querySelector('aside.elpis-slide-panel');
            return { classes: [...document.body.classList], fond: pareil(rgba(getComputedStyle(document.body).backgroundColor), jeton('--app-bg')), rail: rail ? pareil(rgba(getComputedStyle(rail).backgroundColor), jeton('--rail-bg', rail)) : null };
        });
        v.ok(`${tag} — skin appliqué, fond et rail sur les jetons`, (combo.skin ? a.classes.includes('elpis-skin-' + combo.skin) : a.classes.includes('elpis-app-dark')) && a.fond && a.rail === true, JSON.stringify(a));
    }
    v.ok('aucune erreur JS', erreurs.length === 0, erreurs.slice(0, 3).join(' | '));
} finally {
    await nav.close();
    await core.arreter();
}
process.exit(v.bilan());
