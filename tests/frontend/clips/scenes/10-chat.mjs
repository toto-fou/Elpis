// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/10-chat.mjs — clips of the "The chat" section: send, stop and continue, actions of an answer, edit and resend, attach a file, @ mention, / commands, model, thinking effort, reasoning, answer now */
import * as sandbox from "../../aides-bac.mjs";
import { jetons } from "../../lib/faux-llm.mjs";
import { chatPage, INPUT, THREAD } from "../lib/chat.mjs";
import { backToStart, parkPointer, quoted } from "../lib/recording.mjs";

const ANSWER = ".elpis-msg-assistant";
const QUESTION = ".elpis-msg-user";
const MODEL_MENU = "[data-model-manager] > button";
// Frames: home page (greeting and composer), bottom of the thread with the composer, one exchange enlarged.
const HOME = [290, 0, 960, 600];
const BOTTOM = [290, 190, 960, 600];
const EXCHANGE = [366, 40, 800, 500];
/** Template of the default model: it thinks and takes three levels of effort. */
const TEMPLATE =
  '{% if enable_thinking %}<think>{% endif %}{% if reasoning_effort in ["low", "medium", "high"] %}{% endif %}';

export default ({ t, l, model, openStage }) => {
  const chat = chatPage({ t });
  const CONTINUE = `button[aria-label=${quoted(t("chat:message.body.continue_label"))}]`;
  const shownModel = model
    .split("-")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
  const SECOND_MODEL = l({ fr: "assistant-rapide", en: "fast-assistant" });

  // Sandbox files shown by the "@" menu (the throwaway instance has no tool host), then what is typed to find one.
  const FILES = l({
    fr: {
      "README.md": "# Projet de migration\n",
      "docs/cahier-des-charges.md": "# Cahier des charges\n",
      "docs/planning.md":
        "# Planning\n\n- Semaine 1 : cadrage\n- Semaine 2 : reprise des données\n- Semaine 3 : recette\n",
      "src/import_clients.py": "import csv\n",
    },
    en: {
      "README.md": "# Migration project\n",
      "docs/requirements.md": "# Requirements\n",
      "docs/schedule.md":
        "# Schedule\n\n- Week 1: scoping\n- Week 2: data import\n- Week 3: acceptance testing\n",
      "src/import_customers.py": "import csv\n",
    },
  });
  const MENTION = l({
    fr: { ask: "Résume @", filter: "plan", file: "planning.md" },
    en: { ask: "Summarize @", filter: "sched", file: "schedule.md" },
  });
  const file = (path) => ({ name: path.split("/").pop(), path, type: "file" });
  const folder = (name) => ({
    name,
    path: name,
    type: "folder",
    children: Object.keys(FILES)
      .filter((p) => p.startsWith(`${name}/`))
      .map(file),
  });
  const TREE = [folder("docs"), folder("src"), file("README.md")];

  const MINUTES = l({
    fr: [
      "Rédige le compte rendu du comité de pilotage du 12 mars.",
      "Voici le **compte rendu** :\n\n- Budget validé pour le second trimestre\n- Recette prévue du 2 au 13 juin\n- Prochain comité le 9 avril",
    ],
    en: [
      "Write the minutes of the steering committee of March 12.",
      "Here are the **minutes**:\n\n- Budget approved for the second quarter\n- Acceptance testing from June 2 to 13\n- Next committee on April 9",
    ],
  });
  const MINUTES_TITLE = l({ fr: "Compte rendu du comité", en: "Committee minutes" });
  const TESTING = l({
    fr: {
      ask: "Détaille le plan de recette.",
      start:
        "Le plan de recette se déroule en **quatre phases** :\n\n1. Recette technique : flux et traitements de nuit\n2. Recette métier :",
      seen: "Recette métier",
      rest: " parcours clés avec les équipes\n3. Recette de performance : montée en charge\n4. Validation finale avant la bascule",
    },
    en: {
      ask: "Detail the acceptance test plan.",
      start:
        "The acceptance test plan has **four phases**:\n\n1. Technical tests: data flows and night jobs\n2. Business tests:",
      seen: "Business tests",
      rest: " key journeys with the teams\n3. Performance tests: rising load\n4. Final approval before the switchover",
    },
  });
  const held = { release: () => {} };

  // Answers the two sandbox routes the "@" menu reads: the tree and the content of a file.
  async function fakeSandbox(page) {
    await page.route("**/api/sandbox/tree", (route) =>
      route.request().method() === "GET" ? route.fulfill({ json: sandbox.arbre(TREE) }) : route.fallback(),
    );
    await page.route("**/api/sandbox/download**", (route) => {
      const content = FILES[new URL(route.request().url()).searchParams.get("path") || ""];
      return route.fulfill(
        content === undefined
          ? { status: 404, body: "" }
          : { status: 200, contentType: "text/plain; charset=utf-8", body: content },
      );
    });
  }

  // Waits for the end of the answer in progress, its metrics included.
  async function answerEnds(page) {
    await page.waitForSelector(chat.stop, { state: "detached", timeout: 30000 });
    await page.locator(ANSWER).last().locator("[data-metriques]").waitFor();
  }
  async function answered(page) {
    await page.waitForSelector(chat.stop, { timeout: 15000 });
    await answerEnds(page);
  }

  // Out of the picture: chosen model, original generation settings, no recent file in the "@" menu, home page.
  async function start(stage, selected = model) {
    const { page, api } = stage;
    await api.req("PUT", "/api/settings", { sampling_override: {} });
    await page.evaluate((m) => {
      localStorage.setItem("selected_model", m);
      localStorage.removeItem("elpis.mention.recents.v1");
    }, selected);
    await backToStart(stage);
    await chat.home(page);
  }

  // Out of the picture: real exchanges [question, scripted answer] in a new chat with this title.
  async function converse(stage, title, ...exchanges) {
    const { page, core } = stage;
    await start(stage);
    core.llm.scripterTitre(title);
    for (const [question, answer] of exchanges) {
      core.llm.scripter(answer);
      await page.locator(INPUT).last().fill(question);
      await page.locator(chat.send).last().click();
      await answered(page);
    }
    await parkPointer(page);
  }

  return {
    async open() {
      const stage = await openStage({
        outilsEnProcessus: true,
        llm: { gabarit: TEMPLATE, autres: [{ id: SECOND_MODEL, gabarit: "", statut: "loaded" }] },
        configSup: { app: { enable_model_selector: true } },
      });
      await stage.ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
      await fakeSandbox(stage.page);
      return stage;
    },
    clips: [
      {
        name: "chat-send",
        frame: THREAD,
        async prepare(stage) {
          await start(stage);
          stage.core.llm.scripterTitre(l({ fr: "Plan de migration", en: "Migration plan" }));
          stage.core.llm.scripter({
            contenu: l({
              fr: "Voici un plan en **trois étapes** :\n\n1. Sauvegarder la base actuelle\n2. Migrer les tables une par une\n3. Vérifier les données, puis basculer",
              en: "Here is a plan in **three steps**:\n\n1. Back up the current database\n2. Migrate the tables one by one\n3. Check the data, then switch over",
            }),
            tokParS: 80,
          });
        },
        async play({ page }, { pause }) {
          const input = page.locator(INPUT).last();
          await input.click();
          await input.pressSequentially(
            l({ fr: "Propose un plan de migration", en: "Suggest a migration plan" }),
            { delay: 16 },
          );
          await page.locator(chat.send).last().click();
          await answered(page);
          await pause(200);
        },
      },
      {
        name: "chat-stop",
        frame: BOTTOM,
        max: 8,
        async prepare(stage) {
          const { page, core } = stage;
          await converse(stage, MINUTES_TITLE, MINUTES);
          const promesse = new Promise((r) => {
            held.release = r;
          });
          core.llm.scripter(
            {
              contenu: `${TESTING.start} never sent`,
              tokParS: 45,
              retenue: { apres: jetons(TESTING.start).length, promesse },
            },
            { contenu: TESTING.rest, tokParS: 45 },
          );
          await page.locator(INPUT).last().fill(TESTING.ask);
        },
        async play({ page }, { pause }) {
          await page.locator(chat.send).last().click();
          await page.waitForSelector(chat.stop, { timeout: 15000 });
          await page.locator(ANSWER).last().getByText(TESTING.seen).waitFor({ timeout: 20000 });
          await pause(300);
          await page.locator(chat.stop).first().click();
          await page.locator(CONTINUE).waitFor({ timeout: 15000 });
          held.release();
          await pause(400);
          await page.locator(CONTINUE).click();
          await answered(page);
          await pause(200);
        },
      },
      {
        name: "chat-message-actions",
        frame: EXCHANGE,
        max: 7,
        async prepare(stage) {
          await converse(stage, MINUTES_TITLE, MINUTES);
          stage.core.llm.scripter({
            contenu: l({
              fr: "**Comité de pilotage du 12 mars**\n\n1. Le budget du second trimestre est validé.\n2. La recette aura lieu du 2 au 13 juin.\n3. Le prochain comité se tient le 9 avril.",
              en: "**Steering committee of March 12**\n\n1. The budget for the second quarter is approved.\n2. Acceptance testing runs from June 2 to 13.\n3. The next committee meets on April 9.",
            }),
            tokParS: 70,
          });
        },
        async play({ page }, { pause }) {
          const answer = page.locator(ANSWER).last();
          await answer.locator(".markdown-body").last().hover();
          await pause(300);
          await answer.locator(`button[title=${quoted(t("chat:message.footer.copy"))}]`).click();
          await answer.locator(`button[aria-label=${quoted(t("chat:message.footer.copied"))}]`).waitFor();
          await pause(400);
          await answer.locator(`button[title=${quoted(t("chat:message.footer.regenerate"))}]`).click();
          await answered(page);
          await pause(200);
        },
      },
      {
        name: "chat-edit",
        frame: BOTTOM,
        max: 7,
        async prepare(stage) {
          await converse(
            stage,
            l({ fr: "Invitation au lancement", en: "Kick-off invitation" }),
            ...l({
              fr: [
                [
                  "Rédige une invitation à la réunion de lancement.",
                  "Bonjour, vous êtes invités à la **réunion de lancement** du projet, mardi à 10 h, en salle Horizon.",
                ],
                [
                  "Propose un objet pour ce message.",
                  "Objet : **Réunion de lancement du projet, mardi à 10 h en salle Horizon**",
                ],
              ],
              en: [
                [
                  "Write an invitation to the kick-off meeting.",
                  "Hello, you are invited to the project’s **kick-off meeting**, Tuesday at 10 AM, in the Horizon room.",
                ],
                [
                  "Suggest a subject line for this message.",
                  "Subject: **Project kick-off meeting, Tuesday at 10 AM in the Horizon room**",
                ],
              ],
            }),
          );
          stage.core.llm.scripter({
            contenu: l({
              fr: "Objet : **Lancement du projet, mardi 10 h**",
              en: "Subject: **Project kick-off, Tuesday 10 AM**",
            }),
            tokParS: 30,
          });
        },
        async play({ page }, { pause }) {
          const question = page.locator(QUESTION).last();
          await question.hover();
          await pause(300);
          await question.locator(`button[title=${quoted(t("chat:message.row.edit_resend"))}]`).click();
          const box = page.locator("textarea[data-edit-message-input]");
          await box.waitFor();
          await box.press("Control+End");
          await box.pressSequentially(l({ fr: " En moins de six mots.", en: " In under seven words." }), {
            delay: 20,
          });
          await pause(300);
          await question.getByRole("button", { name: t("chat:message.row.send") }).click();
          await answered(page);
          await pause(200);
        },
      },
      {
        name: "chat-files",
        frame: HOME,
        prepare: (stage) => start(stage),
        async play({ page }, { pause }) {
          const chooser = page.waitForEvent("filechooser");
          await page.locator("[data-catalogue-plus]").click();
          const attach = page.getByRole("menuitem", { name: t("chat:page.catalog.attach") });
          await attach.waitFor();
          await pause(400);
          await attach.click();
          await (
            await chooser
          ).setFiles({
            name: "budget-2026.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(
              l({
                fr: "poste;montant\nLicences;12000\nFormation;4500\nAccompagnement;8000\n",
                en: "item;amount\nLicenses;12000\nTraining;4500\nSupport;8000\n",
              }),
            ),
          });
          await page.locator(".file-chip").first().waitFor();
          await pause(300);
          await page
            .locator(INPUT)
            .last()
            .pressSequentially(l({ fr: "Résume ce budget", en: "Summarize this budget" }), { delay: 20 });
          await pause(200);
        },
      },
      {
        name: "chat-mention",
        frame: HOME,
        prepare: (stage) => start(stage),
        async play({ page }, { pause }) {
          const input = page.locator(INPUT).last();
          await input.click();
          await input.pressSequentially(MENTION.ask, { delay: 20 });
          await page.locator("#mention-list").waitFor();
          await pause(400);
          await input.pressSequentially(MENTION.filter, { delay: 40 });
          await pause(300);
          await page.locator("li[data-mention-row]", { hasText: MENTION.file }).click();
          await page.locator(".file-chip-mention").waitFor();
          await pause(200);
        },
      },
      {
        name: "chat-commands",
        frame: HOME,
        prepare: (stage) => start(stage),
        async play({ page }, { pause }) {
          const input = page.locator(INPUT).last();
          await input.click();
          await input.pressSequentially("/", { delay: 20 });
          await page.locator("#slash-list").waitFor();
          await pause(400);
          await input.pressSequentially("pl", { delay: 60 });
          await pause(300);
          await page.locator("#slash-list li[data-slash-row]", { hasText: "/plan" }).first().click();
          await page.locator("[data-plan-chip]").waitFor();
          await pause(200);
        },
      },
      {
        name: "chat-model",
        frame: HOME,
        prepare: (stage) => start(stage, SECOND_MODEL),
        async play({ page }, { pause }) {
          await page.locator(MODEL_MENU).first().click();
          const choice = page.locator(`[data-model-manager] [role="option"][data-modele="${model}"]`);
          await choice.waitFor();
          await pause(400);
          await choice.hover();
          await pause(400);
          await choice.click();
          await page.locator(MODEL_MENU, { hasText: shownModel }).waitFor();
          await pause(200);
        },
      },
      {
        name: "chat-effort",
        frame: HOME,
        prepare: (stage) => start(stage),
        async play({ page }, { pause }) {
          await page.locator(MODEL_MENU).first().click();
          const thinking = page.locator("[data-effort-menu]");
          await thinking.locator("> button").waitFor();
          await pause(300);
          await thinking.locator("> button").click();
          const efforts = page.getByRole("menu", { name: t("chat:page.model_menu.thinking_effort") });
          await efforts.waitFor();
          await pause(400);
          await efforts.locator('[title="high"]').click();
          await thinking.locator("[data-effort-courant]", { hasText: /^\s*high\s*$/ }).waitFor();
          await pause(200);
        },
      },
      {
        name: "chat-reasoning",
        frame: EXCHANGE,
        prepare: (stage) =>
          converse(
            stage,
            l({ fr: "Suites du comité", en: "Committee follow-up" }),
            l({
              fr: [
                "Quelles actions faut-il suivre après le comité ?",
                {
                  raisonnement:
                    "La question porte sur les suites du comité. Je reprends ses trois décisions : le budget, la recette et la date du prochain comité. Chacune appelle une action.",
                  contenu:
                    "Trois actions sont à suivre :\n\n1. Diffuser le budget validé\n2. Préparer le plan de recette\n3. Convoquer le comité du 9 avril",
                },
              ],
              en: [
                "Which actions follow the committee?",
                {
                  raisonnement:
                    "The question is about what comes after the committee. I go back over its three decisions: the budget, the acceptance tests and the date of the next committee. Each one calls for an action.",
                  contenu:
                    "Three actions follow:\n\n1. Share the approved budget\n2. Prepare the acceptance test plan\n3. Call the committee of April 9",
                },
              ],
            }),
          ),
        async play({ page }, { pause }) {
          const title = page.locator("[data-reflexion] button[aria-expanded]").last();
          const text = page.locator(`[id="${await title.getAttribute("aria-controls")}"]`);
          await title.click();
          await text.waitFor();
          await pause(400);
          await text.hover();
          await pause(400);
          await title.click();
          await text.waitFor({ state: "hidden" });
          await pause(200);
        },
      },
      {
        name: "chat-answer-now",
        frame: BOTTOM,
        async prepare(stage) {
          const { page, core } = stage;
          await converse(
            stage,
            l({ fr: "Dates de la recette", en: "Acceptance test dates" }),
            l({
              fr: ["Quand a lieu la recette ?", "La recette est prévue du **2 au 13 juin**."],
              en: ["When are the acceptance tests?", "The acceptance tests run **from June 2 to 13**."],
            }),
          );
          const thought = l({
            fr: "Je compare les dates de la recette avec les jalons du planning, puis je vérifie les dépendances une à une.",
            en: "I compare the test dates with the milestones of the schedule, then I check the dependencies one by one.",
          });
          core.llm.scripter({
            raisonnement: Array.from({ length: 12 }, () => thought).join(" "),
            contenu: l({
              fr: "Non : rien ne retarde la recette, elle peut rester du 2 au 13 juin.",
              en: "No: nothing delays the tests, they can stay from June 2 to 13.",
            }),
            tokParS: 40,
          });
          await page
            .locator(INPUT)
            .last()
            .fill(l({ fr: "Faut-il la décaler ?", en: "Should we postpone them?" }));
        },
        async play({ page }, { pause }) {
          await page.locator(chat.send).last().click();
          const skip = page.getByRole("button", { name: t("chat:message.answer_now") });
          await skip.waitFor({ timeout: 15000 });
          await pause(400);
          await skip.click();
          await answerEnds(page);
          await pause(200);
        },
      },
    ],
  };
};
