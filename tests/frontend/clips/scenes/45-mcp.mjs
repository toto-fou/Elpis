// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/45-mcp.mjs — clips of the "MCP panel" block: tool categories of a conversation, shared server pinned to the panel then switched on, generation settings */
import { Client } from '../../lib/core-reel.mjs';
import { demarrerFauxMcp } from '../../lib/faux-mcp.mjs';
import { CONVERSATIONS, ouvrirAvecOutils, repartir } from './40-routines.mjs';

const PANEL = '.elpis-slide-panel';
const WINDOW = '[role="dialog"][aria-labelledby="mcp-titre"]';
const CHAT = CONVERSATIONS[CONVERSATIONS.length - 1];
/** Account settings these clips change, reset before each one. */
const FRESH_SETTINGS = { mcp_servers: [], shared_mcp_visible: [], sampling_override: {} };
const SERVER = 'Wiki interne';

const WIKI_TOOLS = [
    { name: 'search_pages', description: 'Searches wiki pages by keywords.' },
    { name: 'read_page', description: 'Reads a wiki page.' },
    { name: 'list_spaces', description: 'Lists the wiki spaces.' },
];

// Opens the demo conversation and waits for its last message.
async function openChat(page) {
    await page.locator('[data-chat-row]', { hasText: CHAT.titre }).first().click();
    await page.locator('#app', { hasText: 'sauvegarde complète' }).first().waitFor();
}

// Opens the MCP panel and waits for the end of its slide.
async function openPanel(page) {
    await page.locator('button[title="MCP"]:visible').first().click();
    await page.locator(`${PANEL}:visible`, { hasText: 'Externes' }).first().waitFor();
    await page.waitForTimeout(500);
}

// Resets the shared library to a single server, published by the administrator at `url`; returns its id.
async function publishServer({ admin }, url) {
    for (const srv of (await admin.req('GET', '/api/mcp/shared-servers')).servers) await admin.req('DELETE', `/api/mcp/shared-servers/${srv.id}`);
    const { server } = await admin.req('POST', '/api/mcp/shared-servers', { name: SERVER, type: 'http', url, auth_mode: 'bearer', auth_secret: 'wiki-read-token', enabled: true });
    return server.id;
}

const panelRow = (page, name) => page.locator(`${PANEL} label`, { hasText: name }).first();

export default {
    // The wiki server is a fake MCP server, published for everyone by the administrator account.
    async ouvrir() {
        const wiki = await demarrerFauxMcp({ nom: 'wiki', outils: WIKI_TOOLS });
        let stage = null;
        try {
            stage = await ouvrirAvecOutils();
            const admin = new Client(stage.core.urlMain);
            await admin.req('POST', '/api/login-lite', stage.core.comptes.admin);
            const close = stage.fermer;
            return { ...stage, wiki, admin, fermer: async () => { await close(); await wiki.arreter(); } };
        } catch (e) {
            if (stage) await stage.fermer();
            await wiki.arreter();
            throw e;
        }
    },
    clips: [
        {
            nom: 'mcp-categories',
            max: 6,
            async preparer(stage) {
                const { api, page } = stage;
                const { chats } = await repartir(stage);
                await api.req('PUT', '/api/settings', FRESH_SETTINGS);
                await api.req('PUT', `/api/saved/chats/${chats[CHAT.titre]}/tools`, { tools: ['fs'] });
                await page.reload();
                await openChat(page);
                await page.mouse.move(1276, 796);
                await page.waitForTimeout(400);
            },
            async jouer({ page }, { pause }) {
                await pause(300);
                await page.locator('button[title="MCP"]:visible').first().click();
                await page.locator(`${PANEL}:visible`, { hasText: 'Externes' }).first().waitFor();
                await pause(400);
                await panelRow(page, 'Terminal').locator('.set-switch-track').click();
                await pause(350);
                await panelRow(page, 'Git').locator('.set-switch-track').click();
                await pause(350);
                await panelRow(page, 'Fichiers').locator('[title="Choisir les outils"]').click();
                const writeTool = page.locator(`${PANEL} label`, { hasText: 'write_file' }).locator('input');
                await writeTool.waitFor();
                await pause(350);
                await writeTool.click();
            },
        },
        {
            nom: 'mcp-serveur-externe',
            max: 8,
            async preparer(stage) {
                const { api, page, wiki } = stage;
                await repartir(stage);
                await api.req('PUT', '/api/settings', FRESH_SETTINGS);
                await publishServer(stage, wiki.url);
                await page.reload();
                await openChat(page);
                await openPanel(page);
                await page.mouse.move(1276, 796);
                await page.waitForTimeout(400);
            },
            async jouer({ page }, { pause }) {
                const win = page.locator(WINDOW);
                await pause(300);
                await page.locator('[title="Gérer / ajouter un serveur"]:visible').first().click();
                const shared = win.locator('[data-mcp-row]', { hasText: SERVER });
                await shared.waitFor();
                await pause(400);
                await shared.click();
                const pin = win.locator('label', { hasText: 'Afficher dans le panneau' }).locator('.set-switch-track');
                await pin.hover();
                await pause(400);
                await pin.click();
                // The row drops its "not in the panel" mark once pinned.
                await shared.locator('.ph-eye-slash').waitFor({ state: 'detached' });
                await pause(400);
                const closeButton = win.locator('button[title="Fermer"]');
                await closeButton.hover();
                await pause(300);
                await closeButton.click();
                await win.waitFor({ state: 'detached' });
                const toggle = panelRow(page, SERVER).locator('.set-switch-track');
                await toggle.hover();
                await pause(400);
                await toggle.click();
                await panelRow(page, SERVER).locator('input:checked').waitFor({ state: 'attached' });
            },
        },
        {
            nom: 'generation-reglages',
            max: 6,
            async preparer(stage) {
                const { api, page } = stage;
                await api.req('PUT', '/api/settings', FRESH_SETTINGS);
                await repartir(stage);
                await openChat(page);
                await page.mouse.move(1276, 796);
                await page.waitForTimeout(400);
            },
            async jouer({ page }, { pause }) {
                await pause(300);
                await page.locator('[data-menu-modele] button:visible').first().click();
                const entry = page.locator('[data-reglages-generation]:visible').first();
                await entry.waitFor();
                await pause(400);
                await entry.click();
                const temperature = page.locator('[data-panneau-generation] [data-reglage="temperature"] input');
                await temperature.waitFor();
                await pause(500);
                await temperature.click();
                await temperature.pressSequentially('0,3', { delay: 60 });
                await page.locator('[data-panneau-generation]', { hasText: '1 modifié' }).waitFor();
            },
        },
    ],
};
