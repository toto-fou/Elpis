// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/65-secrets.mjs — clips of the secrets: a web secret created, a Git account added, secrets attached to the chat */
import { revenirAuDepart } from '../lib/tournage.mjs';
import { auRepos, ouvrirParametres } from './60-parametres.mjs';

const SETTINGS = '[role="dialog"][aria-label="Paramètres"]';
/** Body of the Settings window, under its title bar: rail, parts of Secrets and the whole form. */
const BODY = [200, 126, 864, 540];
/** Whole Settings window, down to the button of the form, above the confirmation messages. */
const WINDOW = [112, 60, 1056, 660];
/** Composer of the home page and its "/" menu, to the pixel. */
const COMPOSER = [290, 100, 960, 600];
const SECRETS = ['intranet-rh', 'supervision'].map((name) => ({ kind: 'web-login', name, scope: { origins: [`https://${name}.exemple.fr`] }, username: 'alice', value: 'Valeur-du-coffre-2026' }));

// Empties the vault and the Git accounts of the account, then reloads the home page.
async function empty(stage) {
    const { api } = stage;
    for (const s of (await api.req('GET', '/api/secrets')).secrets) await api.req('DELETE', `/api/secrets/${s.id}`).catch(() => {});
    for (const c of (await api.req('GET', '/api/git/connectors')).connectors) await api.req('DELETE', `/api/git/connectors/${c.id}`);
    await revenirAuDepart(stage);
    await sidebar(stage.page, true);
}

// Opens or folds the sidebar: folded, the blurred background around the Settings window is plain.
async function sidebar(page, open) {
    const button = page.locator(`button[title="${open ? 'Ouvrir' : 'Réduire'} le panneau"]:visible`);
    if (await button.count()) await button.first().click();
    await auRepos(page);
}

// Scrolls the content under the pointer by small steps, for the eye to follow.
async function scroll(page, pause, height) {
    for (let done = 0; done < height; done += 20) {
        await page.mouse.wheel(0, 20);
        await pause(35);
    }
}

export default {
    clips: [
        {
            nom: 'secrets-ajouter',
            cadre: BODY,
            max: 8,
            async preparer(stage) {
                await empty(stage);
                await ouvrirParametres(stage.page, 'Secrets', 'web');
            },
            async jouer({ page }, { pause }) {
                const settings = page.locator(SETTINGS);
                await settings.locator('[data-nouveau-secret]').click();
                const form = settings.locator('[data-formulaire-secret]');
                await form.locator('[data-champ="name"]').pressSequentially('intranet-rh', { delay: 20 });
                const site = form.locator('[data-champ="scope"]').first();
                await site.click();
                await site.pressSequentially('https://rh.exemple.fr', { delay: 20 });
                const user = form.locator('[data-champ="user"]');
                await user.click();
                await user.pressSequentially('alice', { delay: 20 });
                const value = form.locator('[data-champ="value"]');
                await value.click();
                await value.pressSequentially('Valeur-du-coffre', { delay: 20 });
                await pause(250);
                const created = page.waitForResponse((r) => r.url().endsWith('/api/secrets') && r.request().method() === 'POST');
                await form.locator('button[type="submit"]').click();
                await created;
                await settings.locator('[data-onglet-secrets]').getByText('intranet-rh', { exact: true }).waitFor();
                await form.waitFor({ state: 'detached' });
                await auRepos(page);
            },
        },
        {
            nom: 'secrets-git',
            cadre: WINDOW,
            max: 11,
            async preparer(stage) {
                await empty(stage);
                await sidebar(stage.page, false);
                await ouvrirParametres(stage.page, 'Secrets', 'git');
            },
            async jouer({ page }, { pause }) {
                const git = page.locator('[data-onglet-git]');
                await git.getByRole('button', { name: 'Ajouter un compte' }).click();
                const url = git.locator('[data-url]');
                await url.click();
                await url.pressSequentially('https://gitlab.exemple.fr/atelier/portail', { delay: 20 });
                const levels = git.locator('[data-niveau]');
                await levels.nth(2).waitFor();
                await pause(300);
                // Leaving the field recognises the kind of server; the "organisation" level limits the account to its repositories.
                const parsed = page.waitForResponse((r) => r.url().endsWith('/api/git/connectors/parse'));
                await levels.nth(1).click();
                await parsed;
                await levels.nth(1).and(git.locator('[aria-checked="true"]')).waitFor();
                await pause(300);
                await scroll(page, pause, 160);
                const token = git.locator('#git-jeton');
                await token.click();
                await token.pressSequentially('jeton-du-compte-atelier', { delay: 20 });
                await pause(250);
                const added = page.waitForResponse((r) => r.url().endsWith('/api/git/connectors') && r.request().method() === 'POST');
                await git.getByRole('button', { name: 'Ajouter', exact: true }).click();
                await added;
                await git.locator('[data-portee-compte]').waitFor();
                await auRepos(page);
            },
        },
        {
            nom: 'secrets-conversation',
            cadre: COMPOSER,
            max: 6,
            async preparer(stage) {
                await empty(stage);
                for (const s of SECRETS) await stage.api.req('POST', '/api/secrets', s);
                await revenirAuDepart(stage);
            },
            async jouer({ page }, { pause }) {
                const input = page.locator('textarea[placeholder]').last();
                await input.click();
                await input.pressSequentially('/se', { delay: 60 });
                await pause(350);
                await input.press('Enter');
                for (const { name } of SECRETS) {
                    const row = page.locator('li[data-slash-row]', { hasText: name });
                    await row.waitFor();
                    await pause(450);
                    await row.click();
                    await page.getByText(`secret:${name}`).waitFor();
                }
                await pause(300);
                await input.press('Enter');
                await auRepos(page);
                await pause(200);
            },
        },
    ],
};
