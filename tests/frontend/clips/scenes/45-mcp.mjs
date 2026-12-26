// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/45-mcp.mjs — clips of the "MCP panel" section: tool categories of a chat, shared server pinned to the panel then switched on, generation settings */
import { Client } from "../../lib/core-reel.mjs";
import { demarrerFauxMcp } from "../../lib/faux-mcp.mjs";
import { parkPointer, quoted } from "../lib/recording.mjs";
import { routineStage } from "../lib/routines.mjs";

const PANEL = ".elpis-slide-panel";
const WINDOW = '[role="dialog"][aria-labelledby="mcp-titre"]';
/** Account settings these clips change, reset before each one. */
const FRESH_SETTINGS = { mcp_servers: [], shared_mcp_visible: [], sampling_override: {} };
const WIKI_TOOLS = [
  { name: "search_pages", description: "Searches wiki pages by keywords." },
  { name: "read_page", description: "Reads a wiki page." },
  { name: "list_spaces", description: "Lists the wiki spaces." },
];

export default (tools) => {
  const { t, l } = tools;
  const { CHATS, chat, open, startOver } = routineStage(tools);
  const SERVER = l({ fr: "Wiki interne", en: "Internal wiki" });
  const ENTRY = `button[title=${quoted(t("chat:page.sidebar.mcp"))}]:visible`;
  const panelRow = (page, text) => page.locator(`${PANEL} label`, { hasText: text }).first();

  // Account and settings as new, then the latest chat open with these tools on.
  async function openChat(stage, active = []) {
    const { api, page } = stage;
    await api.req("PUT", "/api/settings", FRESH_SETTINGS);
    const { chats } = await startOver(stage);
    await api.req("PUT", `/api/saved/chats/${chats.at(-1)}/tools`, { tools: active });
    await chat.open(stage, chats.at(-1));
    await page.locator(".elpis-msg-assistant").last().waitFor();
    await page.waitForTimeout(400);
    return CHATS.at(-1)[0];
  }

  // Opens the MCP panel and waits for its groups.
  async function openPanel(page) {
    await page.locator(ENTRY).first().click();
    await page
      .locator(`${PANEL}:visible`, { hasText: t("settings:mcp.panel.external") })
      .first()
      .waitFor();
  }

  // Shared library with a single server, published by the administrator at `url`.
  async function publishServer({ admin }, url) {
    for (const s of (await admin.req("GET", "/api/mcp/shared-servers")).servers)
      await admin.req("DELETE", `/api/mcp/shared-servers/${s.id}`);
    await admin.req("POST", "/api/mcp/shared-servers", {
      name: SERVER,
      type: "http",
      url,
      auth_mode: "bearer",
      auth_secret: "wiki-read-token",
      enabled: true,
    });
  }

  return {
    // The wiki server is a fake MCP server, published for everyone by the administrator account.
    async open() {
      const wiki = await demarrerFauxMcp({ nom: "wiki", outils: WIKI_TOOLS });
      let stage = null;
      try {
        stage = await open();
        const admin = new Client(stage.core.urlMain);
        await admin.req("POST", "/api/login-lite", stage.core.comptes.admin);
        return {
          ...stage,
          wiki,
          admin,
          close: async () => {
            await stage.close();
            await wiki.arreter();
          },
        };
      } catch (e) {
        if (stage) await stage.close();
        await wiki.arreter();
        throw e;
      }
    },
    clips: [
      {
        name: "mcp-categories",
        max: 6,
        prepare: (stage) => openChat(stage, ["fs"]),
        async play({ page }, { pause }) {
          await pause(300);
          await openPanel(page);
          await pause(400);
          for (const category of ["shell", "git"]) {
            await panelRow(page, t(`content:tool_categories.${category}`))
              .locator(".set-switch-track")
              .click();
            await pause(350);
          }
          await panelRow(page, t("content:tool_categories.fs"))
            .locator(`[title=${quoted(t("settings:mcp.panel.choose_tools"))}]`)
            .click();
          const writeTool = page.locator(`${PANEL} label`, { hasText: "write_file" }).locator("input");
          await writeTool.waitFor();
          await pause(350);
          await writeTool.click();
        },
      },
      {
        name: "mcp-external-server",
        max: 8,
        async prepare(stage) {
          await publishServer(stage, stage.wiki.url);
          await openChat(stage);
          await openPanel(stage.page);
          await parkPointer(stage.page);
          await stage.page.waitForTimeout(700);
        },
        async play({ page }, { pause }) {
          const win = page.locator(WINDOW);
          const shared = win.locator("[data-mcp-row]", { hasText: SERVER });
          const pin = win
            .locator("label", { hasText: t("settings:mcp.detail.show_in_panel_label") })
            .locator(".set-switch-track");
          const close = win.locator(`button[title=${quoted(t("common:actions.close"))}]`);
          const toggle = panelRow(page, SERVER).locator(".set-switch-track");
          await pause(300);
          await page
            .locator(`[title=${quoted(t("settings:mcp.panel.manage"))}]:visible`)
            .first()
            .click();
          await shared.waitFor();
          await pause(400);
          await shared.click();
          await pin.hover();
          await pause(400);
          await pin.click();
          // The row drops its "not in the panel" mark once pinned.
          await shared.locator(".ph-eye-slash").waitFor({ state: "detached" });
          await pause(400);
          await close.hover();
          await pause(300);
          await close.click();
          await win.waitFor({ state: "detached" });
          await toggle.hover();
          await pause(400);
          await toggle.click();
          await panelRow(page, SERVER).locator("input:checked").waitFor({ state: "attached" });
        },
      },
      {
        name: "generation-settings",
        max: 6,
        prepare: (stage) => openChat(stage),
        async play({ page }, { pause }) {
          await pause(300);
          await page.locator("[data-menu-modele] button:visible").first().click();
          const entry = page.locator("[data-reglages-generation]:visible").first();
          await entry.waitFor();
          await pause(400);
          await entry.click();
          const temperature = page.locator('[data-panneau-generation] [data-reglage="temperature"] input');
          await temperature.waitFor();
          await pause(500);
          await temperature.click();
          await temperature.pressSequentially(l({ fr: "0,3", en: "0.3" }), { delay: 60 });
          await page
            .locator("[data-panneau-generation]", { hasText: t("settings:generation.changed", { count: 1 }) })
            .waitFor();
        },
      },
    ],
  };
};
