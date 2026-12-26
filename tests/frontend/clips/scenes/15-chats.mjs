// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/15-chats.mjs — clips of the "Managing your chats" section: find a chat, search in the thread, rename, delete, select and archive, export */
import { chatPage, storeChat, THREAD } from "../lib/chat.mjs";
import { quoted } from "../lib/recording.mjs";

const MENU = "button[data-menu-conversation]";
const row = (page, title) => page.locator("[data-chat-row]", { hasText: title }).first();

export default ({ t, l, openStage }) => {
  const chat = chatPage({ t });

  // Chats of the account, oldest first, each with a name used by the scenes: title, then exchanges.
  const CHATS = l({
    fr: {
      welcome: [
        "Accueil des nouveaux arrivants",
        [
          [
            "Que préparer pour l’arrivée d’un nouveau collègue ?",
            "Un poste configuré, un badge, et un rendez-vous avec son référent dès le premier matin.",
          ],
        ],
      ],
      minutes: [
        "Compte rendu du comité",
        [
          [
            "Résume le comité de pilotage de mardi.",
            "Budget validé, recette du 2 au 13 juin, prochain comité le 9 avril.",
          ],
        ],
      ],
      tender: [
        "Appel d’offres photocopieurs",
        [
          [
            "Quels critères retenir pour les photocopieurs ?",
            "Le coût à la page, le délai d’intervention et la reprise de l’ancien parc.",
          ],
        ],
      ],
      inventory: [
        "Inventaire du parc informatique",
        [
          [
            "Combien de postes faut-il renouveler ?",
            "D’après l’inventaire, **38 postes** ont plus de cinq ans : 22 portables et 16 fixes.",
          ],
        ],
      ],
      recovery: [
        "Plan de reprise d’activité",
        [
          [
            "Quelles applications redémarrer en premier ?",
            "La messagerie, puis la paie et la gestion des stocks.",
          ],
        ],
      ],
      quotas: [
        "Quotas de la messagerie",
        [
          [
            "Quelle taille de boîte par agent ?",
            "Dix gigaoctets par boîte, vingt pour les boîtes de service.",
          ],
        ],
      ],
      email: [
        "Migration de la messagerie",
        [
          [
            "Quand prévoir la bascule de la messagerie ?",
            "Un vendredi soir : la **bascule** dure environ deux heures, et le week-end laisse le temps de vérifier.",
          ],
          [
            "Qui faut-il prévenir avant ?",
            "Les responsables de service une semaine avant, puis tous les agents la veille.",
          ],
        ],
      ],
      training: [
        "Budget formation 2027",
        [
          [
            "Quel budget prévoir pour la formation en 2027 ?",
            "Sur la base de cette année, comptez **32 000 €** : 20 000 € de stages, 8 000 € de certifications et 4 000 € de déplacements.",
          ],
        ],
      ],
      remote: [
        "Charte de télétravail",
        [
          [
            "Combien de jours de télétravail la charte autorise-t-elle ?",
            "Deux jours par semaine, fixés avec le responsable de service.",
          ],
        ],
      ],
    },
    en: {
      welcome: [
        "Welcoming newcomers",
        [
          [
            "What should be ready for a new colleague?",
            "A configured workstation, a badge, and a meeting with their contact on the first morning.",
          ],
        ],
      ],
      minutes: [
        "Committee minutes",
        [
          [
            "Summarize Tuesday’s steering committee.",
            "Budget approved, acceptance tests from June 2 to 13, next committee on April 9.",
          ],
        ],
      ],
      tender: [
        "Photocopier tender",
        [
          [
            "Which criteria should we use for the photocopiers?",
            "The cost per page, the response time and the buy-back of the old machines.",
          ],
        ],
      ],
      inventory: [
        "Computer inventory",
        [
          [
            "How many workstations need replacing?",
            "According to the inventory, **38 workstations** are over five years old: 22 laptops and 16 desktops.",
          ],
        ],
      ],
      recovery: [
        "Disaster recovery plan",
        [["Which applications should restart first?", "Email, then payroll and stock management."]],
      ],
      quotas: [
        "Email quotas",
        [["What mailbox size per person?", "Ten gigabytes per mailbox, twenty for shared ones."]],
      ],
      email: [
        "Email migration",
        [
          [
            "When should we plan the switchover?",
            "On a Friday evening: the **switchover** takes about two hours, and the weekend leaves time to check.",
          ],
          [
            "Who should be told beforehand?",
            "Department heads one week before, then everyone the day before.",
          ],
        ],
      ],
      training: [
        "Training budget 2027",
        [
          [
            "What training budget should we plan for 2027?",
            "Based on this year, count on **€32,000**: €20,000 for courses, €8,000 for certifications and €4,000 for travel.",
          ],
        ],
      ],
      remote: [
        "Remote work policy",
        [
          [
            "How many remote days does the policy allow?",
            "Two days a week, agreed with the head of department.",
          ],
        ],
      ],
    },
  });
  const TEXTS = l({
    fr: { word: "messagerie", inThread: "bascule", renamed: "Renouvellement des postes" },
    en: { word: "email", inThread: "switchover", renamed: "Workstation replacement" },
  });
  const title = (key) => CHATS[key][0];

  // History of the account as the scenes expect it, archives included, then the page on chat `key` or on the home page.
  async function startFrom(stage, key = "") {
    const { api, page } = stage;
    for (const filter of ["", "?archived=1"])
      for (const c of (await api.req("GET", "/api/saved/chats" + filter)).items || [])
        await api.req("DELETE", `/api/saved/chats/${c.id}`);
    const ids = {};
    for (const [k, [name, exchanges]] of Object.entries(CHATS))
      ids[k] = await storeChat(api, name, exchanges);
    await chat.open(stage, ids[key] ?? null);
    if (key) await page.locator(".elpis-msg-assistant").last().waitFor();
  }

  return {
    open: () => openStage(),
    clips: [
      {
        name: "chats-search",
        prepare: (stage) => startFrom(stage),
        async play({ page }, { pause }) {
          const field = page.locator(
            `input[placeholder=${quoted(t("chat:page.sidebar.search_placeholder"))}]`,
          );
          await pause(300);
          await page
            .locator(`button[title=${quoted(t("chat:page.sidebar.search_chats"))}]`)
            .first()
            .click();
          await field.waitFor();
          await pause(300);
          await field.pressSequentially(TEXTS.word, { delay: 40 });
          await row(page, title("training")).waitFor({ state: "detached" });
          await pause(400);
          await row(page, title("email")).click();
          await page.getByText(CHATS.email[1][1][0]).waitFor();
          await pause(400);
        },
      },
      {
        name: "chats-find-in-thread",
        frame: THREAD,
        prepare: (stage) => startFrom(stage, "email"),
        async play({ page }, { pause }) {
          const entry = page.locator('header [role="menuitem"]', {
            hasText: t("chat:page.chat_menu.search"),
          });
          const field = page.locator(
            `input[placeholder=${quoted(t("chat:page.message_search.placeholder"))}]`,
          );
          await pause(300);
          await page.locator(MENU).click();
          await entry.waitFor();
          await pause(400);
          await entry.click();
          await field.waitFor();
          await pause(300);
          await field.pressSequentially(TEXTS.inThread, { delay: 40 });
          await page.locator("[data-recherche-compteur]").waitFor();
          await page.locator("mark").first().waitFor();
          await pause(400);
        },
      },
      {
        name: "chats-rename",
        prepare: (stage) => startFrom(stage, "inventory"),
        async play({ page }, { pause }) {
          await pause(300);
          await page
            .locator(`header span[title=${quoted(t("chat:page.chat_header.rename_hint"))}]`)
            .dblclick();
          const field = page.locator("#chat-title-edit-input");
          await field.waitFor();
          await pause(300);
          await page.keyboard.press("Control+a");
          await field.pressSequentially(TEXTS.renamed, { delay: 20 });
          await pause(300);
          await page.keyboard.press("Enter");
          await row(page, TEXTS.renamed).waitFor();
          await pause(400);
        },
      },
      {
        name: "chats-delete",
        prepare: (stage) => startFrom(stage, "training"),
        async play({ page }, { pause }) {
          const remove = page.locator("#custom-context-menu button", {
            hasText: t("chat:page.chat_menu.delete"),
          });
          const dialog = page.locator('[role="dialog"][aria-labelledby="app-modal-title"]');
          const confirm = dialog.locator("button", { hasText: t("common:actions.delete") });
          await pause(300);
          await row(page, title("tender")).click({ button: "right" });
          await remove.waitFor();
          await pause(400);
          await remove.click();
          await dialog.waitFor();
          await pause(400);
          await confirm.hover();
          await pause(300);
          await confirm.click();
          await page.locator(".elpis-toast", { hasText: t("chat:history.deleted") }).waitFor();
          await row(page, title("tender")).waitFor({ state: "detached" });
          await pause(400);
        },
      },
      {
        name: "chats-select",
        max: 6,
        prepare: (stage) => startFrom(stage, "training"),
        async play({ page }, { pause }) {
          await pause(300);
          await page.locator(`aside button[title=${quoted(t("chat:page.sidebar.select"))}]`).click();
          await page.getByText(t("chat:page.sidebar.selected", { count: 0 })).waitFor();
          await pause(400);
          for (const [key, ms] of [
            ["tender", 200],
            ["minutes", 200],
            ["welcome", 400],
          ]) {
            await row(page, title(key)).click();
            await pause(ms);
          }
          await page
            .locator(".elpis-rail-bulk button", { hasText: t("chat:page.chat_menu.archive") })
            .click();
          await page
            .locator(".elpis-toast", { hasText: t("chat:history.bulk_archived", { count: 3 }) })
            .waitFor();
          await row(page, title("welcome")).waitFor({ state: "detached" });
          await pause(400);
        },
      },
      {
        name: "chats-export",
        frame: THREAD,
        prepare: (stage) => startFrom(stage, "training"),
        async play({ page }, { pause }) {
          const entry = page.locator('header [role="menuitem"][data-conv-action="exporter"]');
          await pause(300);
          await page.locator(MENU).click();
          await entry.waitFor();
          await pause(400);
          await entry.click();
          for (const format of ["md", "pdf"]) {
            await page.locator(`header [data-conv-export="${format}"]`).hover();
            await pause(500);
          }
        },
      },
    ],
  };
};
