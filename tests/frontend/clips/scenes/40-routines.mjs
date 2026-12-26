// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/40-routines.mjs — clips of the "Routines" section: the assistant, a routine created by hand, its run log, a run on demand, a pause */
import { atRest, parkPointer, quoted } from "../lib/recording.mjs";
import { routineStage } from "../lib/routines.mjs";

const EDITOR = "[data-routine-editor]";
const RUN = `${EDITOR} [data-run-row]`;
/** The editor dialog with a little of the page around it. */
const DIALOG = [96, 60, 1088, 680];
/** The page without the sidebar, under its header. */
const PAGE = [264, 64, 1016, 635];

export default (tools) => {
  const { t, l } = tools;
  const { chat, ROUTINES, RUNS, open, startOver } = routineStage(tools);
  const ENTRY = `button[title=${quoted(t("chat:page.sidebar.routines"))}]:visible`;
  const card = (page, key) => page.locator("[data-routine-card]", { hasText: ROUTINES[key].name });
  const section = (page, key) => page.locator(`${EDITOR} [data-routine-tabs] button`, { hasText: t(key) });

  const TICKETS = l({
    fr: {
      goal: "Résumer les tickets ouverts chaque lundi",
      title: "Routine des tickets",
      hint: "Deux questions, puis je vous montre le brouillon.",
      questions: [
        {
          q: "Quels tickets faut-il résumer ?",
          options: ["Tous les tickets ouverts", "Seulement les tickets urgents", "Ceux qui me sont assignés"],
        },
        {
          q: "Quand voulez-vous être prévenue ?",
          options: ["À chaque exécution", "Seulement en cas d’échec"],
        },
      ],
    },
    en: {
      goal: "Summarize the open tickets every Monday",
      title: "Ticket routine",
      hint: "Two questions, then I show you the draft.",
      questions: [
        {
          q: "Which tickets should I summarize?",
          options: ["All open tickets", "Urgent tickets only", "The ones assigned to me"],
        },
        { q: "When do you want to be told?", options: ["After each run", "Only when it fails"] },
      ],
    },
  });

  // Routines page with these routines, pointer out of the picture.
  async function openPage(stage, keys = []) {
    await startOver(stage, keys);
    await stage.page.locator(ENTRY).first().click();
    await stage.page.locator("[data-routine-list]").waitFor();
    if (keys.length) await card(stage.page, keys.at(-1)).waitFor();
    await parkPointer(stage.page);
    await atRest(stage.page);
  }

  return {
    open,
    clips: [
      {
        name: "routines-assistant",
        max: 8,
        async prepare(stage) {
          await openPage(stage);
          stage.core.llm.scripterTitre(TICKETS.title);
          stage.core.llm.scripter(
            { appels: [{ nom: "ask_user", args: { questions: TICKETS.questions } }] },
            TICKETS.hint,
          );
        },
        async play({ page }, { pause }) {
          await page.locator(`button[title=${quoted(t("routines:page.assistant_title"))}]`).click();
          const form = page.locator(`[aria-label=${quoted(t("chat:core.assistants.routine.title"))}]`);
          const goal = form.locator("textarea").first();
          await goal.click();
          await goal.pressSequentially(TICKETS.goal, { delay: 20 });
          await pause(300);
          await form.locator(`button:has-text(${quoted(t("chat:core.assistants.start"))})`).click();
          await page.locator("[data-ask-bloc]:visible").first().waitFor({ timeout: 30000 });
          await page.waitForSelector(chat.stop, { state: "detached", timeout: 30000 });
          await pause(400);
          await page.locator(".elpis-ask-opt:visible").first().click();
        },
      },
      {
        name: "routines-create",
        max: 11,
        prepare: (stage) => openPage(stage, ["archive", "watch"]),
        async play({ page }, { pause }) {
          await page.locator("[data-routine-new]").click();
          const name = page.locator("#routine-name");
          await name.click();
          await name.pressSequentially(ROUTINES.tickets.name, { delay: 20 });
          const task = page.locator(`${EDITOR} [data-routine-section="task"] textarea`).first();
          await task.click();
          await task.pressSequentially(ROUTINES.tickets.task_prompt, { delay: 20 });
          await pause(300);
          await section(page, "routines:tabs.schedule").click();
          const frequency = page.locator(`${EDITOR} select:has(option[value="weekly"])`);
          await frequency.hover();
          await pause(250);
          await frequency.selectOption("weekly");
          await pause(300);
          await page.locator(`${EDITOR} button:text-is(${quoted(t("routines:weekday.short.thu"))})`).click();
          await pause(400);
          await page.locator("[data-routine-save]").click();
          await card(page, "tickets").waitFor();
          await atRest(page);
        },
      },
      {
        name: "routines-history",
        frame: DIALOG,
        max: 6,
        prepare: (stage) => openPage(stage, ["archive", "tickets", "watch"]),
        async play({ page }, { pause }) {
          await card(page, "watch").locator('[data-card-action="result"]').click();
          await page.locator(`${EDITOR} .markdown-body`).waitFor();
          await atRest(page);
          await pause(500);
          const failed = page.locator(`${RUN}[data-run-status="error"]`);
          await failed.hover();
          await pause(300);
          await failed.click();
          await page.locator(`${EDITOR} .bg-red-50`).waitFor();
          await pause(400);
        },
      },
      {
        name: "routines-run",
        max: 9,
        async prepare(stage) {
          await openPage(stage, ["archive", "tickets", "watch"]);
          stage.core.llm.scripter({ contenu: RUNS[1].summary, attenteMs: 1600 });
        },
        async play({ page }, { pause }) {
          const row = card(page, "watch");
          await row.locator('[data-card-action="run"]').hover();
          await pause(350);
          await row.locator('[data-card-action="run"]').click();
          await row
            .getByText(t("routines:card.running"), { exact: true })
            .first()
            .waitFor({ timeout: 10000 });
          await row
            .getByText(t("routines:card.running"), { exact: true })
            .first()
            .waitFor({ state: "detached", timeout: 20000 });
          await pause(300);
          await row.locator('[data-card-action="result"]').click();
          await page.locator(`${EDITOR} .markdown-body`, { hasText: RUNS[1].summary }).waitFor();
          await atRest(page);
        },
      },
      {
        name: "routines-pause",
        frame: PAGE,
        prepare: (stage) => openPage(stage, ["archive", "tickets", "watch"]),
        async play({ page }, { pause }) {
          const row = card(page, "tickets");
          const power = row.locator('[data-card-action="enabled"]');
          await pause(300);
          await power.hover();
          await pause(400);
          await power.click();
          await row.getByText(t("routines:state.paused")).waitFor();
          await pause(400);
        },
      },
    ],
  };
};
