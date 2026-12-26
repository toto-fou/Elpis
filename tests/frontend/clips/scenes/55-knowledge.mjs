// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/55-knowledge.mjs — clips of what the account knows: skills (library, pinned from the chat, created), long-term memory and saved prompts */
import { ouvrirPlateau, revenirAuDepart } from '../lib/tournage.mjs';

const INPUT = 'textarea[placeholder]';
const SEND = 'button:has(i.ph-paper-plane-right)';
const STREAMING = 'button[title="Arrêter la génération"]';
/** Settings window, framed as in the clips of Settings. */
const WINDOW = [192, 76, 896, 560];
const CHAT = [264, 0, 1016, 635];
const SKILLS = 'div[aria-label="Gestion des skills"]';

const OWN_SKILLS = [
    { name: 'deploiement-preprod', tags: 'deploiement, preprod', description: 'Déployer l’application en préproduction : construction, migration de la base, vérifications.', body: '# Déployer en préproduction\n\n1. Construire l’image depuis la branche `release`.\n2. Lancer la migration de la base.\n3. Vérifier la page de santé, puis prévenir l’équipe.\n' },
    { name: 'compte-rendu-incident', tags: 'incident', description: 'Rédiger le compte rendu d’un incident : chronologie, cause, actions correctives.', body: '# Compte rendu d’incident\n\n1. Chronologie, heure par heure.\n2. Cause retenue.\n3. Actions correctives, avec responsable et échéance.\n' },
];
const ON_CALL_SKILL = '# Prise d’astreinte\n\n1. Lire le journal de la semaine.\n2. Contrôler les liaisons dans la supervision.\n3. Vérifier le téléphone d’astreinte.\n';
const PROFILE = ['Administratrice réseau, responsable des pare-feu et des VPN des sites.', 'Préfère des réponses courtes, avec les commandes à exécuter.'];
const NOTES = ['Fenêtre de maintenance : le jeudi de 20 h à 22 h.', 'Les certificats des tunnels IPsec sont renouvelés chaque année en mars.'];
const FACT = 'L’astreinte réseau change le lundi à 9 h.';
const REQUEST = 'Rédige le compte rendu de la réunion à partir de mes notes : décisions prises, actions avec responsable et échéance, points en suspens.';
const REPLY = 'Voici le compte rendu.\n\n**Décisions**\n\n- La migration du pare-feu de Lyon est fixée au jeudi 12.\n\n**Actions**\n\n- Préparer le plan de retour arrière — équipe réseau, avant mardi.\n\n**Points en suspens**\n\n- Le budget des liaisons de secours reste à valider.';

// Empties the account for these clips: their chats, its own skills, prompts and memory.
async function empty({ api, core }) {
    const kept = new Set(core.chats.map((c) => c.id));
    for (const c of (await api.req('GET', '/api/saved/chats')).items.filter((x) => !kept.has(x.id))) await api.req('DELETE', `/api/saved/chats/${c.id}`);
    for (const s of (await api.req('GET', '/api/skills?scope=user')).skills) await api.req('DELETE', `/api/skills/${encodeURIComponent(s.name)}?scope=user`);
    for (const p of (await api.req('GET', '/api/prompts')).items) await api.req('DELETE', `/api/prompts/${p.id}`);
    for (const store of ['user', 'memory']) await api.req('PUT', `/api/memory/state/${store}`, { entries: [] });
}

// Leaves the open chat, empties the account, puts what the clip needs, then reloads the home page.
async function setUp(stage, { skills = false, memory = false, prompts = [] } = {}) {
    const { api } = stage;
    await home(stage.page);
    await empty(stage);
    if (skills) for (const s of OWN_SKILLS) await api.req('POST', '/api/skills', { scope: 'user', ...s });
    await api.req('PUT', '/api/settings', { memory_enabled: memory });
    if (memory) {
        await api.req('PUT', '/api/memory/state/user', { entries: PROFILE });
        await api.req('PUT', '/api/memory/state/memory', { entries: NOTES });
    }
    for (const p of prompts) await api.req('POST', '/api/prompts', p);
    await revenirAuDepart(stage);
    await home(stage.page);
}

// The application reopens the last chat: "Nouveau chat" brings the home page back.
async function home(page) {
    await page.locator('button:has-text("Nouveau chat"):visible').first().click();
    await page.getByText('Comment puis-je vous aider').waitFor();
    await page.mouse.move(1276, 796);
}

// Opens Settings on a tab of the rail, pointer out of the way.
async function openSettings(page, tab) {
    await page.locator('button[title="Paramètres"]:visible').first().click();
    await page.locator(`aside button:has-text("${tab}"):visible`).first().click();
    await page.mouse.move(1276, 796);
}

export default {
    async ouvrir() { return ouvrirPlateau({ outilsEnProcessus: true }); },
    clips: [
        {
            nom: 'skills-bibliotheque',
            cadre: WINDOW,
            async preparer(stage) {
                await setUp(stage, { skills: true });
                await openSettings(stage.page, 'Skills');
                await stage.page.locator(`${SKILLS} [role="tree"]`).first().waitFor();
            },
            async jouer({ page }, { pause }) {
                await pause(400);
                await page.locator('[data-sous-menu] [data-section="perso"]').click();
                const row = page.locator(SKILLS).getByText('deploiement-preprod', { exact: true }).first();
                await row.waitFor();
                await pause(700);
                await row.click();
                const step = page.locator(SKILLS).getByText('Lancer la migration de la base.');
                await step.waitFor();
                await pause(400);
                await step.hover();
            },
        },
        {
            nom: 'skills-epingler',
            cadre: CHAT,
            async preparer(stage) { await setUp(stage, { skills: true }); },
            async jouer({ page }, { pause }) {
                const input = page.locator(INPUT).last();
                await input.click();
                await input.pressSequentially('/', { delay: 20 });
                await page.locator('#slash-list').waitFor();
                await pause(400);
                await input.pressSequentially('dep', { delay: 60 });
                const row = page.locator('li[data-slash-row]', { hasText: 'deploiement-preprod' });
                await row.waitFor();
                await pause(600);
                await row.click();
                const pinned = page.locator('.elpis-compose-card').getByText('deploiement-preprod');
                await pinned.waitFor();
                await pinned.hover();
            },
        },
        {
            nom: 'skills-creer',
            max: 7,
            async preparer(stage) {
                await setUp(stage, { skills: true });
                await openSettings(stage.page, 'Skills');
                await stage.page.locator('[data-sous-menu] [data-section="perso"]').click();
                await stage.page.locator(SKILLS).getByText('deploiement-preprod', { exact: true }).first().waitFor();
                await stage.page.mouse.move(1276, 796);
            },
            async jouer({ page }, { pause }) {
                const skills = page.locator(SKILLS);
                await skills.locator('button:has-text("Nouveau")').first().click();
                const name = skills.locator('input[placeholder="deploy-staging"]');
                await name.click();
                await name.pressSequentially('prise-astreinte', { delay: 20 });
                const description = skills.locator('input[placeholder^="Quand et comment"]');
                await description.click();
                await description.pressSequentially('Prendre l’astreinte réseau : contrôles du lundi.', { delay: 20 });
                await skills.locator('textarea').fill(ON_CALL_SKILL);
                await pause(400);
                await skills.locator('button:has-text("Créer")').first().click();
                const created = skills.getByText('prise-astreinte', { exact: true }).first();
                await created.waitFor();
                await created.hover();
            },
        },
        {
            nom: 'memoire',
            async preparer(stage) { await setUp(stage, { memory: true }); },
            async jouer({ page }, { pause }) {
                const input = page.locator(INPUT).last();
                await input.click();
                await input.pressSequentially('/memory', { delay: 20 });
                await pause(400);
                await input.press('Enter');
                await page.locator('[data-mem-text]').first().waitFor();
                await pause(400);
                await page.locator('[data-mem-edit]').hover();
            },
        },
        {
            nom: 'memoire-chat',
            cadre: CHAT,
            max: 7,
            async preparer(stage) {
                await setUp(stage, { memory: true });
                stage.core.llm.scripterTitre('Astreinte réseau');
                stage.core.llm.scripter({ appels: [{ nom: 'memory', args: { action: 'add', store: 'memory', content: FACT } }] }, 'C’est noté : l’astreinte réseau change le lundi à 9 h. Je m’en souviendrai dans nos prochaines conversations.');
            },
            async jouer({ page }, { pause }) {
                const input = page.locator(INPUT).last();
                await input.click();
                await input.pressSequentially('Retiens que l’astreinte réseau change le lundi à 9 h.', { delay: 20 });
                await pause(200);
                await page.locator(SEND).last().click();
                await page.waitForSelector(STREAMING, { timeout: 15000 });
                await page.waitForSelector(STREAMING, { state: 'detached', timeout: 30000 });
                const effect = page.locator('[data-effects] > .elpis-effect .elpis-effect-head').first();
                await effect.waitFor();
                await pause(400);
                await effect.click();
                await page.locator('[data-effect-added]').first().waitFor();
                await page.locator('[data-effect-undo]').first().waitFor();
                await page.locator('[data-effect-added]').first().hover();
            },
        },
        {
            nom: 'memoire-editer',
            cadre: WINDOW,
            max: 6,
            async preparer(stage) {
                await setUp(stage, { memory: true });
                await openSettings(stage.page, 'Mémoire');
                await stage.page.locator('[data-mem-text]').first().waitFor();
            },
            async jouer({ page }, { pause }) {
                await page.locator('[data-mem-edit]').click();
                await page.locator('[data-mem-add-user]').click();
                const entry = page.locator('[data-mem-entry-user]').last();
                await entry.pressSequentially('Assure l’astreinte réseau une semaine sur quatre.', { delay: 20 });
                await pause(300);
                await page.locator('[data-mem-save]').click();
                const added = page.locator('[data-mem-text]', { hasText: 'astreinte réseau' });
                await added.waitFor();
                await added.hover();
            },
        },
        {
            nom: 'prompts-sauvegarder',
            max: 8,
            async preparer(stage) {
                const { api, page } = stage;
                await setUp(stage);
                const { id } = await api.req('POST', '/api/saved/chats/new', {});
                await api.req('PUT', `/api/saved/chats/${id}/save-messages`, { title: 'Réunion d’exploitation', messages: [{ role: 'user', content: REQUEST }, { role: 'assistant', content: REPLY }] });
                await revenirAuDepart(stage);
                await page.locator('[data-chat-row]', { hasText: 'Réunion d’exploitation' }).first().click();
                await page.getByText('Voici le compte rendu.').waitFor();
                await page.mouse.move(1276, 796);
            },
            async jouer({ page }, { pause }) {
                await page.getByText(REQUEST).hover();
                await pause(300);
                await page.locator('button[title="Sauvegarder"]').first().click();
                const box = page.locator('[role="dialog"]', { hasText: 'Sauvegarder' });
                await box.locator('input').pressSequentially('Compte rendu de réunion', { delay: 20 });
                await pause(200);
                await box.locator('button:has-text("Valider")').click();
                await box.waitFor({ state: 'hidden' });
                const input = page.locator(INPUT).last();
                await input.click();
                await input.pressSequentially('/prompt', { delay: 20 });
                await pause(300);
                await input.press('Enter');
                const row = page.locator('[data-slash-level="prompt"] li[data-slash-row]', { hasText: 'Compte rendu de réunion' });
                await row.waitFor();
                await pause(400);
                await row.click();
                await page.waitForFunction((t) => document.querySelector('.elpis-compose-card textarea')?.value === t, REQUEST);
                await input.hover();
            },
        },
    ],
};
