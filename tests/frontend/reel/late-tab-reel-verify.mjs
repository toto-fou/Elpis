// SPDX-License-Identifier: MIT
/** tests/frontend/reel/late-tab-reel-verify.mjs — one chat in two tabs against the real TS core, then an answer cut by a lost connection: what the server holds is never erased, and the message of the late tab comes back to its input area */
// Recipe: ELPIS_NODE_MODULES=…/services/browser/node_modules [ELPIS_CHROMIUM=/opt/pw-browsers/chromium] node tests/frontend/reel/late-tab-reel-verify.mjs
import net from 'node:net';
import { demarrerCoreReel, lancerNavigateur, contexteConnecte, attendreMontage, verifications, Client } from '../lib/core-reel.mjs';

const STOP = 'button[title="Arrêter la génération"]';
const LONG = Array.from({ length: 60 }, (_, i) => `Phrase ${i + 1} de la longue réponse.`).join(' ') + ' Fin de la longue réponse.';

/** Network between the browser and the core: `cut` drops what is under way and refuses the rest, until `restore`. */
async function network(target) {
    const open = new Set();
    let up = true;
    const server = net.createServer((near) => {
        if (!up) return near.destroy();
        const far = net.connect(Number(new URL(target).port), '127.0.0.1');
        for (const [a, b] of [[near, far], [far, near]]) {
            open.add(a);
            a.on('error', () => {}).on('close', () => { open.delete(a); b.destroy(); }).pipe(b);
        }
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const cut = () => { up = false; for (const s of open) s.destroy(); };
    return { url: `http://127.0.0.1:${server.address().port}`, cut, restore: () => { up = true; }, close: () => { cut(); server.close(); } };
}

const v = verifications('late-tab-reel');
const core = await demarrerCoreReel({ tokParS: 60 });
const link = await network(core.urlMain);
const browser = await lancerNavigateur();
try {
    const [chat] = core.chats;
    const context = await contexteConnecte(browser, link.url, core.comptes.user);
    const errors = [];
    const open = async () => {
        const page = await context.newPage();
        page.on('pageerror', (e) => errors.push(String(e.message || e)));
        await page.goto(link.url + '/');
        await attendreMontage(page);
        await page.locator(`text=${chat.titre}`).first().click();
        await shows(page, `${chat.titre} : question ${chat.echanges}`);
        return page;
    };
    const shows = (page, text, timeout = 15000) => page.waitForFunction((t) => document.body.innerText.includes(t), text, { timeout }).then(() => true, () => false);
    const composer = (page) => page.locator('textarea[placeholder]').last();
    const send = async (page, text) => {
        if (text !== undefined) await composer(page).fill(text);
        await page.locator('button:has(i.ph-paper-plane-right)').last().click({ timeout: 5000 }).catch(() => {});
    };
    const api = new Client(core.urlMain);
    await api.req('POST', '/api/login-lite', core.comptes.user);
    const stored = async () => (await api.req('GET', `/api/saved/chats/${chat.id}`)).messages || [];
    const holds = async (...texts) => {
        const all = (await stored()).map((m) => String(m.content));
        return texts.every((t) => all.some((c) => c.includes(t)));
    };
    const until = async (check, ms = 30000) => {
        for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await check()) return true;
        return false;
    };

    const [first, second] = [await open(), await open()];
    core.llm.scripter('Réponse au premier onglet.');
    await send(first, 'Message du premier onglet');
    v.ok('first tab: answered and stored', await until(() => holds('Message du premier onglet', 'Réponse au premier onglet.')));
    await first.waitForSelector(STOP, { state: 'detached', timeout: 15000 }).catch(() => {});

    await send(second, 'Message du second onglet');
    v.ok('second tab, late: its thread is brought up to date', await shows(second, 'Réponse au premier onglet.'));
    v.ok('what the first tab wrote is still stored', await holds('Message du premier onglet', 'Réponse au premier onglet.'));
    v.ok('the message is back in the input area', await until(async () => (await composer(second).inputValue()) === 'Message du second onglet', 5000), await composer(second).inputValue());
    v.ok('the page says so', await shows(second, "Votre message n'est pas parti", 5000));

    core.llm.scripter('Réponse au second onglet.');
    await send(second);
    v.ok('sent again: accepted, after the exchange of the first tab', await until(() => holds('Message du premier onglet', 'Réponse au premier onglet.', 'Message du second onglet', 'Réponse au second onglet.')));
    await second.waitForSelector(STOP, { state: 'detached', timeout: 15000 }).catch(() => {});

    core.llm.scripter(LONG);
    await send(second, 'Raconte longuement');
    await shows(second, 'Phrase 3 de');
    link.cut();
    v.ok('connection lost: the answer ends on the server', await until(() => holds('Fin de la longue réponse.')));
    await second.waitForSelector(STOP, { state: 'detached', timeout: 20000 }).catch(() => {});
    link.restore();
    v.ok('the page has only a part of it', !(await second.evaluate(() => document.body.innerText)).includes('Fin de la longue réponse.'));
    await send(second, 'Et ensuite ?');
    v.ok('next message: the whole answer is shown', await shows(second, 'Fin de la longue réponse.'));
    v.ok('and still stored', await holds('Raconte longuement', 'Fin de la longue réponse.'));
    v.ok('the message is back in the input area', await until(async () => (await composer(second).inputValue()) === 'Et ensuite ?', 5000), await composer(second).inputValue());

    core.llm.scripter('La suite.');
    await send(second);
    v.ok('sent again: accepted', await until(() => holds('Fin de la longue réponse.', 'Et ensuite ?', 'La suite.')));
    v.ok('no JS error', errors.length === 0, errors.join(' | '));
} finally {
    await browser.close();
    link.close();
    await core.arreter();
}
process.exit(v.bilan());
