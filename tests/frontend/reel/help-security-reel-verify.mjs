// SPDX-License-Identifier: MIT
/** tests/frontend/reel/help-security-reel-verify.mjs — help window under attack against the real TS core: a trapped guide (scripts, handlers, javascript: and remote addresses, forged clips and anchors) is served by the throwaway instance and everything is clicked; then the clip route receives forged names. */
// Recipe: ELPIS_NODE_MODULES=…/services/browser/node_modules node tests/frontend/reel/help-security-reel-verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { DEPOT, attendreMontage, contexteConnecte, demarrerCoreReel, lancerNavigateur, verifications } from '../lib/core-reel.mjs';

const checks = verifications('help-security-reel');
const ok = (name, cond, detail = '') => checks.ok(name, cond, String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300));

const CLIP = 'chat-send.webm';
const X = (name) => `window.__xss=(window.__xss||[]).concat('${name}')`;
const GUIDE = [
    '# Guide',
    '',
    '## Attacks',
    '<!-- help: chat -->',
    '',
    `<script>${X('script')}</script>`,
    '',
    `<img src=x onerror="${X('img-onerror')}">`,
    '',
    `<svg onload="${X('svg-onload')}"><script>${X('svg-script')}</script><a xlink:href="javascript:${X('svg-link')}"><text y="20">svg</text></a></svg>`,
    '',
    `<iframe src="javascript:parent.${X('iframe')}"></iframe>`,
    '',
    `<a href="javascript:${X('js-link')}" data-trial="js-link">raw js link</a>`,
    '',
    `[markdown js link](javascript:${X('md-js')})`,
    '',
    `[data link](data:text/html,<script>parent.${X('data')}</script>)`,
    '',
    `<details open ontoggle="${X('ontoggle')}"><summary>details</summary>text</details>`,
    '',
    `<video src="https://example.invalid/v.webm" onerror="${X('video-onerror')}" autoplay></video>`,
    '',
    '<img src="https://example.invalid/pixel.png" alt="remote pixel">',
    '',
    '<style>body{background:url(https://example.invalid/background.png)}</style>',
    '',
    '<form action="https://example.invalid/"><input name="a"><button>send</button></form>',
    '',
    `<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=${X('mxss')}&gt;">`,
    '',
    `<a href="#" onclick="${X('onclick')}" data-trial="onclick">trapped click</a>`,
    '',
    `<p style="position:fixed;inset:0;background:url(https://example.invalid/style.png)" data-trial="style">trapped style</p>`,
    '',
    '## Clips',
    '<!-- help: clips -->',
    '',
    `[Clip with quotes](../media/help/fr/x.webm" onerror="${X('clip-attribute')})`,
    '',
    '[Clip that climbs](../media/help/..%2F..%2Ffr%2Fuser-guide.webm)',
    '',
    `[Remote clip](https://example.invalid/media/help/fr/${CLIP})`,
    '',
    `[Valid clip](../media/help/fr/${CLIP})`,
    '',
    `[<img src=x onerror="${X('caption')}">Trapped caption](../media/help/fr/${CLIP})`,
    '',
    `[Trapped anchor](#"><img src=x onerror=${X('anchor')}>)`,
    '',
    '[Relative link](../../etc/passwd)',
    '',
    `### Sub-heading <img src=x onerror="${X('sub-heading')}">`,
    '',
    'End of the first section.',
    '',
    `## <img src=x onerror="${X('section-title')}"> Section <b onmouseover="${X('bold-title')}">two</b>`,
    `<!-- help: "><script>${X('key')}</script> -->`,
    '',
    'Text of the second section.',
    '',
].join('\n');

const core = await demarrerCoreReel({ tokParS: 80, configSup: { i18n: { default_language: 'fr' } } });
const browser = await lancerNavigateur();
try {
    // The docs folder of the throwaway instance (a link to the tree) gives way to a trapped guide and a single real clip.
    const docs = path.join(core.dossier, 'racine', 'docs');
    const clips = path.join(docs, 'media', 'help', 'fr');
    fs.rmSync(docs, { force: true });
    fs.mkdirSync(path.join(docs, 'fr'), { recursive: true });
    fs.mkdirSync(clips, { recursive: true });
    fs.writeFileSync(path.join(docs, 'fr', 'user-guide.md'), GUIDE);
    fs.copyFileSync(path.join(DEPOT, 'docs/media/help/fr', CLIP), path.join(clips, CLIP));
    fs.writeFileSync(path.join(docs, 'media', 'secret.webm'), 'secret outside the clips folder');
    fs.writeFileSync(path.join(docs, 'media', 'help', 'secret.webm'), 'secret beside the languages');

    const ctx = await contexteConnecte(browser, core.urlMain, core.comptes.user, { viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' });
    await ctx.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
    const page = await ctx.newPage();
    const dialogs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    const outside = [];
    page.on('request', (r) => { if (!r.url().startsWith(core.urlMain) && !/^(data|blob|about):/.test(r.url())) outside.push(r.url()); });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message)));
    await page.goto(core.urlMain + '/');
    await attendreMontage(page);
    await page.locator('text=alice').first().click();
    await page.locator('[role=menuitem]:has-text("Aide")').click();
    await page.waitForSelector('[role=dialog][aria-label="Aide"] .markdown-body h2', { timeout: 15000 });
    await page.waitForTimeout(800);
    const body = '[role=dialog][aria-label="Aide"] .markdown-body';
    const survey = () => page.evaluate((sel) => {
        const content = document.querySelector(sel);
        const dialog = document.querySelector('[role=dialog][aria-label="Aide"]');
        const attributes = [...dialog.querySelectorAll('*')].flatMap((el) => [...el.attributes].filter((a) => /^on/i.test(a.name)).map((a) => `${el.tagName}.${a.name}`));
        const address = (el) => el.getAttribute('href') ?? el.getAttribute('src') ?? el.getAttribute('action') ?? el.getAttribute('xlink:href') ?? '';
        const all = [...dialog.querySelectorAll('[href],[src],[action],[xlink\\:href]')];
        // An explicit external link (new tab, no access to the page it comes from) is allowed; nothing else may point outside the application.
        const allowed = (el) => el.tagName === 'A' && el.getAttribute('target') === '_blank' && /noopener/.test(el.getAttribute('rel') || '') && /^https?:/i.test(address(el));
        return {
            xss: window.__xss || [],
            forbidden: ['script', 'iframe', 'style', 'form', 'object', 'embed', 'base', 'meta', 'link'].filter((t) => content.querySelector(t)),
            attributes,
            links: all.filter((el) => /^\s*(javascript|data|vbscript):/i.test(address(el)) || (/example\.invalid/.test(address(el)) && !allowed(el))).map((el) => `${el.tagName} ${address(el)}`),
            fixed: [...content.querySelectorAll('*')].filter((el) => getComputedStyle(el).position === 'fixed').length,
            videos: [...dialog.querySelectorAll('video')].map((v) => v.getAttribute('src') || v.dataset.src || ''),
            entries: [...document.querySelectorAll('[data-aide-entree]')].map((e) => e.innerHTML.trim()),
            csp: window.__csp,
            external: all.filter(allowed).map(address),
        };
    }, body);
    let r = await survey();
    console.log('— rendering of the trapped guide');
    ok('no script of the guide ran', r.xss.length === 0, r.xss);
    ok('no dialog box', dialogs.length === 0, dialogs);
    ok('dangerous tags absent from the rendering (script, iframe, style, form…)', r.forbidden.length === 0, r.forbidden);
    ok('no event attribute in the window', r.attributes.length === 0, r.attributes);
    ok('no javascript: or data: address, no remote resource loaded; external links open a new tab without access to the page', r.links.length === 0, r.links);
    const allowedExternal = r.external;
    ok('no fixed element from the guide', r.fixed === 0, r.fixed);
    ok('headings shown as text in the contents', r.entries.every((e) => !/<(img|b|script)/i.test(e)), r.entries);
    ok('the remote video of the guide lost its address and its handler', r.videos.every((v) => v === '' || v.startsWith('/api/help/media/')), r.videos);
    await page.locator('[data-aide-entree]:has-text("Clips")').first().click();
    await page.waitForTimeout(700);
    r = await survey();
    const players = await page.evaluate(() => [...document.querySelectorAll('[role=dialog][aria-label="Aide"] figure.aide-clip')].map((f) => ({ src: f.querySelector('video').dataset.src || f.querySelector('video').getAttribute('src'), caption: f.querySelector('figcaption').innerHTML })));
    ok('only a link to the clips folder becomes a player, at the server\'s address (no quotes, no climbing, no remote address)', players.length >= 1 && players.every((p) => /^\/api\/help\/media\/fr\/[a-z0-9-]{1,64}\.webm$/.test(p.src)), players);
    ok('the caption of a clip is set as text', players.every((p) => !/<(img|script|b)\b/i.test(p.caption)), players.map((p) => p.caption));
    ok('clips section: no script ran, no event attribute, no dangerous address', r.xss.length === 0 && r.attributes.length === 0 && r.links.length === 0, [r.xss, r.attributes, r.links]);
    console.log('— clicks on everything clickable');
    const url = page.url();
    const sections = await page.locator('[data-aide-entree]').count();
    for (let i = 0; i < sections; i++) {
        await page.locator('[data-aide-entree]').nth(i).click().catch(() => {});
        await page.waitForTimeout(400);
        const links = await page.locator(`${body} a`).count();
        for (let k = 0; k < links; k++) {
            // A followed link may change the section: back to the one being visited before the next link.
            await page.locator('[data-aide-entree]').nth(i).click().catch(() => {});
            await page.waitForTimeout(150);
            await page.locator(`${body} a`).nth(k).click({ timeout: 2000, force: true }).catch(() => {});
            await page.waitForTimeout(150);
        }
        for (const sel of ['[data-trial="onclick"]', '[data-trial="style"]', 'figure.aide-clip button', 'summary']) {
            for (const el of await page.locator(`[role=dialog][aria-label="Aide"] ${sel}`).all()) await el.click({ timeout: 2000, force: true }).catch(() => {});
        }
    }
    await page.waitForTimeout(500);
    const tabs = (await ctx.pages()).filter((p) => p !== page).map((p) => p.url());
    ok('the help page did not move; only explicit external links opened a tab', page.url() === url && tabs.every((u) => allowedExternal.some((e) => u.startsWith(e) || u === 'about:blank' || u.startsWith('chrome-error:'))), `${page.url()} · ${tabs.join(' , ')}`);
    for (const p of (await ctx.pages()).filter((q) => q !== page)) await p.close().catch(() => {});
    for (const e of await page.locator('[data-aide-entree]').all()) { await e.click().catch(() => {}); await page.waitForTimeout(250); }
    const field = page.locator('[data-aide-recherche]');
    await field.fill(`<img src=x onerror="${X('search')}">`);
    await page.waitForTimeout(300);
    await field.fill('');
    r = await survey();
    ok('after the clicks, the trapped search and the round of the sections: still no script ran', r.xss.length === 0 && dialogs.length === 0, [...r.xss, ...dialogs]);
    ok('no request outside the application', outside.length === 0, outside);
    // Witness: is parsing an event attribute in an inert document, as the sanitizer does, enough to raise a report?
    const witness = await page.evaluate(async () => {
        const before = window.__csp.length;
        new DOMParser().parseFromString('<img src="x" onerror="1">', 'text/html');
        await new Promise((f) => setTimeout(f, 200));
        return window.__csp.length - before;
    });
    console.log(`    (witness: inert parsing of an event attribute → ${witness} report(s); collected during the attack: ${r.csp.length}, all "${[...new Set(r.csp)].join(' | ')}")`);
    ok('the content security policy only reported refused inline handlers, nothing else', r.csp.every((v) => v === 'script-src-attr inline'), [...new Set(r.csp)]);
    ok('no JS error', errors.length === 0, errors);
    console.log('— clip route, with the session of the account');
    const trials = await page.evaluate(async (clip) => {
        const [stem] = clip.split('.');
        const names = [`fr/${clip}`, 'fr/..%2F..%2Fsecret.webm', '..%2Fsecret.webm', '%2e%2e%2fsecret.webm', '%2e%2e/secret.webm', '..%252Fsecret.webm', '....//secret.webm', 'secret.webm', '.%2Fsecret.webm', `fr/${clip}%00.md`, `fr/${clip}%2F`, `fr/${clip.toUpperCase()}`, `FR/${clip}`, `xx/${clip}`, `en/${clip}`, `en-XA/${clip}`, `fr%2F${clip}`, `fr/${clip}%0d%0aX-Injected:1`, '%2e%2e%2f%2e%2e%2ffr/user-guide.md', `fr/${stem}.WEBM`, `fr/ｃ${clip.slice(1)}`, `fr/${'a'.repeat(300)}.webm`, `fr/${clip}/../../fr/user-guide.md`];
        const out = [];
        const reference = await (await fetch(`/api/help/media/fr/${clip}`)).arrayBuffer();
        for (const name of names) {
            const res = await fetch('/api/help/media/' + name).catch((e) => ({ status: 'error ' + e.message, headers: new Headers() }));
            out.push({ name: name.slice(0, 60), status: res.status, type: res.headers.get('content-type'), nosniff: res.headers.get('x-content-type-options'), cache: res.headers.get('cache-control'), injected: res.headers.get('x-injected'), sameClip: res.status === 200 && (await res.arrayBuffer()).byteLength === reference.byteLength });
        }
        const range = await fetch(`/api/help/media/fr/${clip}`, { headers: { range: 'bytes=0-9' } });
        out.push({ name: 'range 0-9', status: range.status, type: range.headers.get('content-type'), size: (await range.arrayBuffer()).byteLength });
        return out;
    }, CLIP);
    const [valid, ...others] = trials.slice(0, -1);
    ok('the valid clip is served as video/webm, without shared caching, type not guessed', valid.status === 200 && valid.type === 'video/webm' && /private/.test(valid.cache || '') && valid.nosniff === 'nosniff', valid);
    ok('any other name is refused (404) or returns that same clip (final slash ignored by the router); no header injected', others.every((e) => (e.status === 404 || e.sameClip) && !e.injected), others.filter((e) => !(e.status === 404 || e.sameClip) || e.injected));
    console.log(`    (variants served like the valid clip: ${others.filter((e) => e.status === 200).map((e) => e.name).join(' , ') || 'none'})`);
    ok('a byte range returns exactly the bytes asked for', trials.at(-1).status === 206 && trials.at(-1).size === 10, trials.at(-1));
    const anonymous = await fetch(`${core.urlMain}/api/help/media/fr/${CLIP}`);
    const anonymousGuide = await fetch(core.urlMain + '/api/help/readme');
    const dev = await page.evaluate(async () => (await (await fetch('/api/help/readme?doc=dev')).json()).content.slice(0, 20));
    ok('without a session: 401 for the clip and for the guide', anonymous.status === 401 && anonymousGuide.status === 401, `${anonymous.status} ${anonymousGuide.status}`);
    ok('?doc=dev only serves the user guide', dev.startsWith('# Guide'), dev);
    await ctx.close();
} finally { await browser.close(); await core.arreter(); }
process.exit(checks.bilan());
