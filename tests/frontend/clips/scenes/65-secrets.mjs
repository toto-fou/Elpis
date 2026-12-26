// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/65-secrets.mjs — clips of the secrets: a web secret created, a Git account added, secrets attached to the chat */
import { INPUT } from "../lib/chat.mjs";
import { atRest, backToStart, quoted } from "../lib/recording.mjs";
import { settingsWindow } from "../lib/settings.mjs";

/** Body of the Settings window, under its title bar: rail, parts of Secrets and the whole form. */
const BODY = [200, 126, 864, 540];
/** Whole Settings window, down to the button of the form, above the confirmation messages. */
const WINDOW = [112, 60, 1056, 660];
/** Composer of the home page and its "/" menu, to the pixel. */
const COMPOSER = [290, 100, 960, 600];

const TEXTS = {
  fr: {
    secret: ["intranet-rh", "https://rh.exemple.fr", "Valeur-du-coffre"],
    vault: ["intranet-rh", "supervision"],
    domain: "exemple.fr",
    repository: "https://gitlab.exemple.fr/atelier/portail",
    token: "jeton-du-compte-atelier",
  },
  en: {
    secret: ["hr-portal", "https://hr.example.com", "Value-from-the-vault"],
    vault: ["hr-portal", "monitoring"],
    domain: "example.com",
    repository: "https://gitlab.example.com/workshop/portal",
    token: "token-of-the-workshop",
  },
};

// Scrolls the content under the pointer by small steps, for the eye to follow.
async function scroll(page, pause, height) {
  for (let done = 0; done < height; done += 20) {
    await page.mouse.wheel(0, 20);
    await pause(35);
  }
}

export default (tools) => {
  const { t, l } = tools;
  const text = l(TEXTS);
  const settings = settingsWindow(tools);
  const SECRETS = t("settings:rail.secrets.label");

  // Opens or folds the sidebar: folded, the blurred background around the Settings window is plain.
  async function sidebar(page, open) {
    const button = page.locator(
      `button[title=${quoted(open ? t("chat:page.sidebar.open_panel") : t("chat:page.sidebar.collapse_panel"))}]:visible`,
    );
    if (await button.count()) await button.first().click();
    await atRest(page);
  }

  // Empties the vault and the Git accounts of the account, then reloads the home page.
  async function empty(stage) {
    const { api } = stage;
    for (const s of (await api.req("GET", "/api/secrets")).secrets)
      await api.req("DELETE", `/api/secrets/${s.id}`).catch(() => {});
    for (const c of (await api.req("GET", "/api/git/connectors")).connectors)
      await api.req("DELETE", `/api/git/connectors/${c.id}`);
    await backToStart(stage);
    await sidebar(stage.page, true);
  }

  return {
    clips: [
      {
        name: "secrets-add",
        frame: BODY,
        max: 8,
        async prepare(stage) {
          await empty(stage);
          await settings.open(stage.page, SECRETS, "web");
        },
        async play({ page }, { pause }) {
          const win = page.locator(settings.dialog);
          const [name, site, value] = text.secret;
          await win.locator("[data-nouveau-secret]").click();
          const form = win.locator("[data-formulaire-secret]");
          await form.locator('[data-champ="name"]').pressSequentially(name, { delay: 20 });
          for (const [field, typed] of [
            ["scope", site],
            ["user", "alice"],
            ["value", value],
          ]) {
            const input = form.locator(`[data-champ="${field}"]`).first();
            await input.click();
            await input.pressSequentially(typed, { delay: 20 });
          }
          await pause(250);
          const created = page.waitForResponse(
            (r) => r.url().endsWith("/api/secrets") && r.request().method() === "POST",
          );
          await form.locator('button[type="submit"]').click();
          await created;
          await win.locator("[data-onglet-secrets]").getByText(name, { exact: true }).waitFor();
          await form.waitFor({ state: "detached" });
          await atRest(page);
        },
      },
      {
        name: "secrets-git",
        frame: WINDOW,
        max: 11,
        async prepare(stage) {
          await empty(stage);
          await sidebar(stage.page, false);
          await settings.open(stage.page, SECRETS, "git");
        },
        async play({ page }, { pause }) {
          const git = page.locator("[data-onglet-git]");
          await git.getByRole("button", { name: t("settings:git.add") }).click();
          const url = git.locator("[data-url]");
          await url.click();
          await url.pressSequentially(text.repository, { delay: 20 });
          const levels = git.locator("[data-niveau]");
          await levels.nth(2).waitFor();
          await pause(300);
          // The kind of server is recognised from the address; the organisation level limits the account to its repositories.
          await levels.nth(1).click();
          await levels.nth(1).and(git.locator('[aria-checked="true"]')).waitFor();
          await pause(300);
          await scroll(page, pause, 160);
          const token = git.locator("#git-jeton");
          await token.click();
          await token.pressSequentially(text.token, { delay: 20 });
          await pause(250);
          const added = page.waitForResponse(
            (r) => r.url().endsWith("/api/git/connectors") && r.request().method() === "POST",
          );
          await git.getByRole("button", { name: t("common:actions.add"), exact: true }).click();
          await added;
          await git.locator("[data-portee-compte]").waitFor();
          await atRest(page);
        },
      },
      {
        name: "secrets-chat",
        frame: COMPOSER,
        max: 6,
        async prepare(stage) {
          await empty(stage);
          for (const name of text.vault)
            await stage.api.req("POST", "/api/secrets", {
              kind: "web-login",
              name,
              scope: { origins: [`https://${name}.${text.domain}`] },
              username: "alice",
              value: text.secret[2],
            });
          await backToStart(stage);
        },
        async play({ page }, { pause }) {
          const input = page.locator(INPUT).last();
          await input.click();
          await input.pressSequentially("/se", { delay: 60 });
          await pause(350);
          await input.press("Enter");
          for (const name of text.vault) {
            const row = page.locator("li[data-slash-row]", { hasText: name });
            await row.waitFor();
            await pause(450);
            await row.click();
            await page.getByText(`secret:${name}`).waitFor();
          }
          await pause(300);
          await input.press("Enter");
          await atRest(page);
          await pause(200);
        },
      },
    ],
  };
};
