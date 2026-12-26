// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/56-templates.mjs — clips of the prompt templates: one inserted from the chat, one created in Settings */
import { ouvrirPlateau, revenirAuDepart } from '../lib/tournage.mjs';

const INPUT = 'textarea[placeholder]';
const CHAT = [264, 0, 1016, 635];
/** Whole Settings window: the sheet of a variable opens at its bottom. */
const WINDOW = [72, 45, 1136, 710];
const TEMPLATE = { name: 'resume', title: 'Résumé de document', content: 'Résume le document joint pour {{destinataire | placeholder="ex. la direction"}}, en {{longueur | select:options=["5 lignes","10 lignes","une page"]}}, sur un ton {{ton | select:options=["neutre","formel"]}}.' };

// Home page of an account that holds these templates only; this instance has no sandbox, its message stays out of the picture.
async function setUp(stage, templates) {
    const { api, page } = stage;
    for (const t of (await api.req('GET', '/api/prompt-templates')).items) await api.req('DELETE', `/api/prompt-templates/${t.id}`);
    for (const t of templates) await api.req('POST', '/api/prompt-templates', t);
    await revenirAuDepart(stage);
    await page.locator('button:has-text("Nouveau chat"):visible').first().click();
    await page.getByText('Comment puis-je vous aider').waitFor();
    await page.evaluate(() => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('.elpis-toasts { display: none }');
        document.adoptedStyleSheets.push(sheet);
    });
    await page.mouse.move(1276, 796);
}

export default {
    async ouvrir() { return ouvrirPlateau({ outilsEnProcessus: true }); },
    clips: [
        {
            nom: 'prompts-template',
            cadre: CHAT,
            max: 8,
            async preparer(stage) { await setUp(stage, [TEMPLATE]); },
            async jouer({ page }, { pause }) {
                const input = page.locator(INPUT).last();
                await input.click();
                await input.pressSequentially('/template', { delay: 20 });
                await pause(300);
                await input.press('Enter');
                const row = page.locator('[data-slash-level="template"] li[data-slash-row]', { hasText: 'Résumé de document' });
                await row.waitFor();
                await pause(300);
                await row.click();
                await page.locator('[data-template-fill]').waitFor();
                const reader = page.locator('#tpl-f-destinataire');
                await reader.click();
                await reader.pressSequentially('la direction', { delay: 30 });
                await page.locator('#tpl-f-longueur').selectOption('10 lignes');
                await pause(700);
                await page.locator('[data-template-insert]').click();
                await page.waitForFunction(() => (document.querySelector('.elpis-compose-card textarea')?.value || '').includes('la direction'));
                await input.hover();
            },
        },
        {
            nom: 'templates-creer',
            cadre: WINDOW,
            max: 12,
            async preparer(stage) {
                const { page } = stage;
                await setUp(stage, []);
                await page.locator('button[title="Paramètres"]:visible').first().click();
                await page.locator('aside button:has-text("Prompts"):visible').first().click();
                await page.locator('[data-prompts-view-templates]').click();
                await page.locator('[data-template-empty]').waitFor();
                await page.mouse.move(1276, 796);
            },
            async jouer({ page }, { pause }) {
                await page.locator('[data-template-new]').click();
                await page.locator('[data-template-title]').pressSequentially('Réponse à un client', { delay: 25 });
                await page.locator('[data-template-content]').click();
                await page.keyboard.type('Réponds sur un ton ', { delay: 25 });
                await page.keyboard.type('{{', { delay: 150 });
                await page.locator('[data-variable-menu]').waitFor();
                await pause(500);
                for (let i = 0; i < 2; i++) {
                    await page.keyboard.press('ArrowDown');
                    await pause(200);
                }
                await page.keyboard.press('Enter');
                await page.locator('[data-variable-sheet]').waitFor();
                await pause(300);
                await page.keyboard.type('ton', { delay: 80 });
                await page.keyboard.press('Enter');
                await page.keyboard.press('Control+a');
                await page.keyboard.type('neutre\nformel\namical', { delay: 40 });
                await pause(500);
                await page.locator('[data-template-test]').click();
                await page.locator('[data-template-fill]').waitFor();
                await pause(400);
                await page.locator('#tpl-f-ton').selectOption('amical');
                await pause(300);
            },
        },
    ],
};
