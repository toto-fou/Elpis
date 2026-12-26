// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/05-getting-started.mjs — clips of the "Getting started" sections: tour of the interface, account menu, sign-in */
import { chatPage, storeChat } from "../lib/chat.mjs";
import { quoted } from "../lib/recording.mjs";

const MCP_PANEL = '.elpis-slide-panel:has(h3:has-text("MCP"))';

export default ({ t, l, model, openStage }) => {
  const chat = chatPage({ t });
  const sidebar = (key) => `aside button[title^=${quoted(t(key))}]:visible`;
  const MORE = "aside [data-menu-plus]:visible";
  const ACCOUNT = "aside [data-menu-compte]:visible";
  const COLLAPSE = `button[title=${quoted(t("chat:page.sidebar.collapse_panel"))}]`;
  const EXPAND = `button[title=${quoted(t("chat:page.sidebar.open_panel"))}]`;
  const greeting = t("chat:page.welcome.greeting", { name: "alice" });

  // Chats of the sidebar, oldest first: title, question, answer, then duration and speed of the answer.
  const CHATS = l({
    fr: [
      [
        "Note de cadrage",
        "Propose un plan pour la note de cadrage du projet.",
        "Voici un plan en **quatre parties** :\n\n1. Contexte et enjeux\n2. Périmètre\n3. Planning et jalons\n4. Risques",
        2.1,
        46.3,
      ],
      [
        "Relecture du contrat",
        "Relis la clause de confidentialité et signale les points à préciser.",
        "Deux points sont à préciser :\n\n- la durée de l’engagement\n- la liste des destinataires autorisés",
        1.8,
        47.9,
      ],
      [
        "Budget prévisionnel",
        "Résume les postes du budget prévisionnel.",
        "Le budget compte **trois postes** : licences, formation et accompagnement.",
        1.4,
        48.6,
      ],
      [
        "Compte rendu du comité",
        "Rédige le compte rendu du comité de pilotage du 12 mars.",
        "Voici le **compte rendu** :\n\n- Budget validé pour le second trimestre\n- Recette prévue du 2 au 13 juin\n- Prochain comité le 9 avril",
        2.4,
        45.8,
      ],
    ],
    en: [
      [
        "Project brief",
        "Suggest an outline for the project brief.",
        "Here is an outline in **four parts**:\n\n1. Background and goals\n2. Scope\n3. Schedule and milestones\n4. Risks",
        2.1,
        46.3,
      ],
      [
        "Contract review",
        "Review the confidentiality clause and point out what needs clarifying.",
        "Two points need clarifying:\n\n- how long the commitment lasts\n- the list of authorized recipients",
        1.8,
        47.9,
      ],
      [
        "Provisional budget",
        "Summarize the items of the provisional budget.",
        "The budget has **three items**: licenses, training and support.",
        1.4,
        48.6,
      ],
      [
        "Committee minutes",
        "Write the minutes of the steering committee of March 12.",
        "Here are the **minutes**:\n\n- Budget approved for the second quarter\n- Acceptance testing from June 2 to 13\n- Next committee on April 9",
        2.4,
        45.8,
      ],
    ],
  });

  return {
    async open() {
      const stage = await openStage({ outilsEnProcessus: true });
      await stage.api.req("POST", "/api/saved/chats/clear-all", {});
      for (const [title, question, answer, duration, speed] of CHATS) {
        const metrics = {
          model,
          duration,
          write_tps: speed,
          input_tokens: 1840,
          output_tokens: Math.round(duration * speed),
          kv_cache: { used: 1900, total: 32768, pct: 6 },
        };
        await storeChat(stage.api, title, [
          { role: "user", content: question },
          { role: "assistant", content: answer, metrics },
        ]);
      }
      return stage;
    },
    clips: [
      {
        name: "interface-tour",
        max: 10,
        prepare: ({ page }) => chat.home(page),
        async play({ page }, { pause }) {
          const menu = page.getByRole("menu", { name: t("chat:page.more_menu.label") });
          await page
            .locator("[data-chat-row]", { hasText: CHATS.at(-1)[0] })
            .first()
            .click();
          await page.locator(".markdown-body").first().waitFor();
          await pause(300);
          await page.locator(sidebar("chat:page.sidebar.mcp")).click();
          await page.locator(MCP_PANEL).waitFor();
          await pause(300);
          await page.locator(MCP_PANEL).locator("button:has(i.ph-x)").first().click();
          await page.locator(MCP_PANEL).waitFor({ state: "hidden" });
          await pause(200);
          await page.locator(MORE).click();
          await menu.waitFor();
          await pause(300);
          await page.locator(MORE).click();
          await menu.waitFor({ state: "hidden" });
          for (const target of [
            ACCOUNT,
            sidebar("chat:page.notifications.title"),
            sidebar("chat:page.sidebar.settings"),
          ]) {
            await page.locator(target).hover();
            await pause(150);
          }
          await page.locator(COLLAPSE).click();
          await page.locator(EXPAND).waitFor();
          await pause(300);
          await page.locator(EXPAND).click();
          await page.locator(COLLAPSE).waitFor();
          await pause(200);
          await page.locator(chat.newChat).last().click();
          await page.getByRole("heading", { name: greeting }).waitFor();
          await pause(400);
        },
      },
      {
        name: "account-menu",
        frame: [0, 490, 496, 310],
        prepare: ({ page }) => chat.home(page),
        async play({ page }, { pause }) {
          await page.locator(ACCOUNT).click();
          const menu = page.getByRole("menu", { name: new RegExp(t("chat:page.account_menu.label")) });
          await menu.waitFor();
          await pause(400);
          await menu.getByRole("menuitem", { name: t("chat:page.account_menu.help") }).hover();
          await pause(400);
          await menu.getByRole("menuitem", { name: t("chat:page.account_menu.sign_out") }).hover();
          await pause(200);
        },
      },
      {
        name: "sign-in",
        async prepare({ page, ctx, core }) {
          await ctx.clearCookies();
          await page.goto(core.urlMain + "/");
          await page.locator("#login-identifiant").waitFor();
        },
        async play({ page, core }, { pause }) {
          const { username, password } = core.comptes.user;
          for (const [field, text] of [
            ["#login-identifiant", username],
            ["#login-mdp", password],
          ]) {
            await page.locator(field).click();
            await page.locator(field).pressSequentially(text, { delay: 20 });
          }
          await pause(200);
          await page.getByRole("button", { name: t("auth:login.submit") }).click();
          await page.getByRole("heading", { name: greeting }).waitFor();
          await pause(200);
        },
      },
    ],
  };
};
