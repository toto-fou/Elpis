// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/56-templates.mjs — clips of the prompt templates: one inserted from the chat, one created in Settings */
import { INPUT, THREAD, chatPage } from "../lib/chat.mjs";
import { backToStart, parkPointer } from "../lib/recording.mjs";
import { settingsWindow } from "../lib/settings.mjs";

/** Whole Settings window: the sheet of a variable opens at its bottom. */
const WINDOW = [72, 45, 1136, 710];

const TEXTS = {
  fr: {
    template: {
      name: "resume",
      title: "Résumé de document",
      content:
        'Résume le document joint pour {{destinataire | placeholder="ex. la direction"}}, en {{longueur | select:options=["5 lignes","10 lignes","une page"]}}, sur un ton {{ton | select:options=["neutre","formel"]}}.',
    },
    reader: ["destinataire", "la direction"],
    length: ["longueur", "10 lignes"],
    fresh: {
      title: "Réponse à un client",
      start: "Réponds sur un ton ",
      variable: "ton",
      options: "neutre\nformel\namical",
      choice: "amical",
    },
  },
  en: {
    template: {
      name: "summary",
      title: "Document summary",
      content:
        'Summarize the attached document for {{reader | placeholder="e.g. the management"}}, in {{length | select:options=["5 lines","10 lines","one page"]}}, in a {{tone | select:options=["neutral","formal"]}} tone.',
    },
    reader: ["reader", "the management"],
    length: ["length", "10 lines"],
    fresh: {
      title: "Reply to a customer",
      start: "Reply in this tone: ",
      variable: "tone",
      options: "neutral\nformal\nfriendly",
      choice: "friendly",
    },
  },
};

export default (tools) => {
  const { t, l, openStage } = tools;
  const text = l(TEXTS);
  const chat = chatPage(tools);
  const settings = settingsWindow(tools);

  // Home page of an account that holds these templates only.
  async function setUp(stage, templates) {
    const { api, page } = stage;
    for (const old of (await api.req("GET", "/api/prompt-templates")).items)
      await api.req("DELETE", `/api/prompt-templates/${old.id}`);
    for (const template of templates) await api.req("POST", "/api/prompt-templates", template);
    await backToStart(stage);
    await chat.home(page);
  }

  return {
    open: () => openStage({ outilsEnProcessus: true }),
    clips: [
      {
        name: "prompts-template",
        frame: THREAD,
        max: 8,
        prepare: (stage) => setUp(stage, [text.template]),
        async play({ page }, { pause }) {
          const input = page.locator(INPUT).last();
          await input.click();
          await input.pressSequentially("/template", { delay: 20 });
          await pause(300);
          await input.press("Enter");
          const row = page.locator('[data-slash-level="template"] li[data-slash-row]', {
            hasText: text.template.title,
          });
          await row.waitFor();
          await pause(300);
          await row.click();
          await page.locator("[data-template-fill]").waitFor();
          const reader = page.locator(`#tpl-f-${text.reader[0]}`);
          await reader.click();
          await reader.pressSequentially(text.reader[1], { delay: 30 });
          await page.locator(`#tpl-f-${text.length[0]}`).selectOption(text.length[1]);
          await pause(700);
          await page.locator("[data-template-insert]").click();
          await page.waitForFunction(
            (s) => (document.querySelector(".elpis-compose-card textarea")?.value || "").includes(s),
            text.reader[1],
          );
          await input.hover();
        },
      },
      {
        name: "templates-create",
        frame: WINDOW,
        max: 12,
        async prepare(stage) {
          const { page } = stage;
          await setUp(stage, []);
          await settings.open(page, t("settings:rail.prompts.label"));
          await page.locator("[data-prompts-view-templates]").click();
          await page.locator("[data-template-empty]").waitFor();
          await parkPointer(page);
        },
        async play({ page }, { pause }) {
          await page.locator("[data-template-new]").click();
          await page.locator("[data-template-title]").pressSequentially(text.fresh.title, { delay: 25 });
          await page.locator("[data-template-content]").click();
          await page.keyboard.type(text.fresh.start, { delay: 25 });
          await page.keyboard.type("{{", { delay: 150 });
          await page.locator("[data-variable-menu]").waitFor();
          await pause(500);
          for (let i = 0; i < 2; i++) {
            await page.keyboard.press("ArrowDown");
            await pause(200);
          }
          await page.keyboard.press("Enter");
          await page.locator("[data-variable-sheet]").waitFor();
          await pause(300);
          await page.keyboard.type(text.fresh.variable, { delay: 80 });
          await page.keyboard.press("Enter");
          await page.keyboard.press("Control+a");
          await page.keyboard.type(text.fresh.options, { delay: 40 });
          await pause(500);
          await page.locator("[data-template-test]").click();
          await page.locator("[data-template-fill]").waitFor();
          await pause(400);
          await page.locator(`#tpl-f-${text.fresh.variable}`).selectOption(text.fresh.choice);
          await pause(300);
        },
      },
    ],
  };
};
