// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/12-chat-acting.mjs — clips of the chat when the assistant acts: tools and their detail, task list, questions, context and compaction, plan mode, background jobs, agents, chart */
import { demarrerFauxMcp } from "../../lib/faux-mcp.mjs";
import { demarrerFauxHote, Interne, JETON_SERVICE } from "../../lib/jobs-reel.mjs";
import { Client } from "../../lib/core-reel.mjs";
import { apiTurn, BOTTOM, chatPage, INPUT, storeChat, THREAD } from "../lib/chat.mjs";
import { quoted } from "../lib/recording.mjs";

/** The thread alone, under its header. */
const THREAD_ONLY = [264, 45, 1016, 635];

export default ({ t, l, openStage }) => {
  const chat = chatPage({ t });
  const WIKI_NAME = l({ fr: "Wiki interne", en: "Internal wiki" });

  // Pages of the wiki served by the simulated external MCP server.
  const WIKI = l({
    fr: {
      backup: [
        "Sauvegarde mensuelle",
        "1. Lancer la sauvegarde le premier lundi du mois.\n2. Vérifier le rapport reçu par courriel.\n3. Ranger la copie externe au coffre.",
      ],
      restore: [
        "Restauration d’un poste",
        "1. Démarrer le poste sur la clé de secours.\n2. Choisir la sauvegarde la plus récente.\n3. Vérifier l’ouverture de session.",
      ],
      remote: [
        "Charte de télétravail",
        "Deux jours de télétravail par semaine, fixés avec le responsable.\nLe matériel est fourni par le service informatique.",
      ],
    },
    en: {
      backup: [
        "Monthly backup",
        "1. Start the backup on the first Monday of the month.\n2. Check the report received by email.\n3. Store the external copy in the safe.",
      ],
      restore: [
        "Restoring a workstation",
        "1. Start the workstation from the rescue key.\n2. Choose the most recent backup.\n3. Check that signing in works.",
      ],
      remote: [
        "Remote work policy",
        "Two remote days a week, agreed with the manager.\nThe IT department provides the equipment.",
      ],
    },
  });
  const pages = Object.values(WIKI);
  const WIKI_TOOLS = [
    {
      name: "search_pages",
      description: "Searches the pages of the wiki.",
      inputSchema: { type: "object", properties: { query: { type: "string" } } },
      reponse: () =>
        `${l({ fr: `${pages.length} pages trouvées :`, en: `${pages.length} pages found:` })}\n${pages.map(([title]) => `- ${title}`).join("\n")}`,
      delaiMs: 450,
    },
    {
      name: "read_page",
      description: "Reads a page of the wiki.",
      inputSchema: { type: "object", properties: { title: { type: "string" } } },
      reponse: (a) => pages.find(([title]) => title === a.title)?.[1] ?? "not found",
      delaiMs: 450,
    },
  ];
  // Personal agent of the account: it searches the internal wiki.
  const LIBRARIAN = {
    name: l({ fr: "documentaliste", en: "librarian" }),
    description: l({
      fr: "cherche une règle dans le wiki interne et la résume",
      en: "finds a rule in the internal wiki and sums it up",
    }),
    prompt: "You search the internal wiki and report what the pages say, with the page title.",
  };

  // Stage of the block: in-process families, the wiki published by the administrator, and a simulated tool host that confirms the stops asked for.
  async function open() {
    const wiki = await demarrerFauxMcp({ nom: "internal-wiki", outils: WIKI_TOOLS });
    let internal = null;
    const host = await demarrerFauxHote({
      surKill: async (ids, by, purge) => {
        if (!purge && internal)
          for (const id of ids)
            await internal.evenement(id, {
              trigger: "killed",
              spec: "killed",
              state: "killed",
              exit_code: null,
              signal: "SIGTERM",
              by,
              tail: [],
              log_lines: 0,
              log_bytes: 0,
            });
      },
    });
    const stopServices = () => Promise.all([wiki.arreter(), host.arreter()]);
    let stage = null;
    try {
      stage = await openStage({
        outilsEnProcessus: true,
        hotesOutils: host,
        envSup: { LOCAL_MCP_TOKEN: JETON_SERVICE },
      });
      const admin = new Client(stage.core.urlMain);
      await admin.req("POST", "/api/login-lite", stage.core.comptes.admin);
      const { server } = await admin.req("POST", "/api/mcp/shared-servers", {
        name: WIKI_NAME,
        type: "http",
        url: wiki.url,
        auth_mode: "",
        enabled: true,
      });
      await stage.api.req("PUT", "/api/settings", {
        shared_mcp_visible: [server.id],
        custom_agents: [{ ...LIBRARIAN, mcp_server_ids: [server.id] }],
      });
      internal = new Interne(stage.core.urlMain, 2, stage.core.comptes.user.username);
      return {
        ...stage,
        wikiTool: `ext:${server.id}`,
        internal,
        close: async () => {
          await stage.close();
          await stopServices();
        },
      };
    } catch (e) {
      if (stage) await stage.close();
      await stopServices();
      throw e;
    }
  }

  // Stored chat with these active tools, opened on the page; returns its id.
  async function openStored(stage, title, { exchanges = [], tools = [] } = {}) {
    const id = await storeChat(stage.api, title, exchanges);
    await stage.api.req("PUT", `/api/saved/chats/${id}/tools`, { tools });
    await chat.open(stage, id);
    return id;
  }

  // Turn of the assistant: it searches the wiki, reads a page, then answers; without a sentence between the two calls, both steps share one line of the thread.
  const wikiTurn = ([title], answer, between = "") => [
    {
      contenu: l({
        fr: "Je cherche la procédure dans le wiki interne.",
        en: "I am looking for the procedure in the internal wiki.",
      }),
      appels: [{ nom: "search_pages", args: { query: title.toLowerCase() } }],
    },
    { contenu: between, appels: [{ nom: "read_page", args: { title } }] },
    answer,
  ];

  // Turn started through the API and kept open while `during` runs: a background job registers only during a turn.
  async function heldTurn(stage, id, question, answer, during) {
    let release = () => {};
    const promesse = new Promise((r) => {
      release = r;
    });
    stage.core.llm.scripter({ contenu: answer, retenue: { apres: 2, promesse } });
    const turn = apiTurn(stage, id, [{ role: "user", content: question }]);
    try {
      return await during();
    } finally {
      release();
      await turn;
    }
  }

  // Exchanges of a long project chat, then the summary asked for in the last turn and the one compaction keeps.
  const PROJECT = l({
    fr: {
      title: "Projet de gestion documentaire",
      ask: "Fais-moi la synthèse du projet.",
      exchanges: [
        [
          "Quels services sont concernés par la gestion documentaire ?",
          "Trois services : la comptabilité, les achats et les ressources humaines.",
        ],
        ["Quel est le calendrier ?", "Cadrage en janvier, pilote en mars, généralisation en juin."],
        ["Quel budget faut-il prévoir ?", "Environ 48 000 € : licences, reprise des archives et formation."],
        ["Quels sont les risques ?", "La reprise des archives papier et la disponibilité des référents."],
        [
          "Qui reprend les archives ?",
          "Un prestataire numérise les dossiers, les services valident par lots.",
        ],
        ["Comment former les équipes ?", "Deux ateliers d’une heure par service, puis un guide en ligne."],
        ["Qui assure le support ?", "Le service informatique, avec un référent dans chaque service."],
        ["Comment tester avant le pilote ?", "Sur un jeu de 200 documents réels, avec les comptables."],
        ["Quand a lieu la bascule ?", "Un vendredi soir, pour vérifier les droits pendant le week-end."],
        ["Que reste-t-il à décider ?", "La durée de conservation des factures et le plan de classement."],
      ],
      answer:
        "Voici la synthèse du projet :\n\n- **Périmètre** : comptabilité, achats et ressources humaines\n- **Calendrier** : cadrage en janvier, pilote en mars, généralisation en juin\n- **Budget** : environ 48 000 €\n- **Points ouverts** : conservation des factures, plan de classement",
      compacted:
        "## Contexte\nProjet de gestion documentaire pour trois services.\n\n## Faits établis\nCadrage en janvier, pilote en mars, généralisation en juin ; budget d’environ 48 000 €.\n\n## Reste à décider\nDurée de conservation des factures et plan de classement.",
    },
    en: {
      title: "Document management project",
      ask: "Give me a summary of the project.",
      exchanges: [
        [
          "Which departments does the document system cover?",
          "Three departments: accounting, purchasing and human resources.",
        ],
        ["What is the schedule?", "Scoping in January, pilot in March, rollout in June."],
        ["What budget should we plan?", "About €48,000: licenses, archive import and training."],
        ["What are the risks?", "Importing the paper archives and the availability of the contacts."],
        [
          "Who imports the archives?",
          "A contractor scans the files, the departments approve them in batches.",
        ],
        ["How do we train the teams?", "Two one-hour workshops per department, then an online guide."],
        ["Who provides support?", "The IT department, with a contact in each department."],
        ["How do we test before the pilot?", "On a set of 200 real documents, with the accountants."],
        ["When is the switchover?", "On a Friday evening, to check the permissions over the weekend."],
        ["What is left to decide?", "How long invoices are kept, and the filing plan."],
      ],
      answer:
        "Here is the summary of the project:\n\n- **Scope**: accounting, purchasing and human resources\n- **Schedule**: scoping in January, pilot in March, rollout in June\n- **Budget**: about €48,000\n- **Open points**: how long invoices are kept, filing plan",
      compacted:
        "## Context\nDocument management project for three departments.\n\n## Established facts\nScoping in January, pilot in March, rollout in June; budget of about €48,000.\n\n## Left to decide\nHow long invoices are kept, and the filing plan.",
    },
  });

  const SITE = l({
    fr: {
      title: "Mise à jour du site vitrine",
      ask: "Prépare la mise à jour du site vitrine.",
      tasks: ["Inventorier les pages", "Mettre à jour les mentions légales", "Vérifier les liens", "Publier"],
      answer: "L’inventaire est fait : douze pages. Je mets à jour les mentions légales.",
    },
    en: {
      title: "Website update",
      ask: "Prepare the update of the public website.",
      tasks: ["List the pages", "Update the legal notice", "Check the links", "Publish"],
      answer: "The list is done: twelve pages. I am updating the legal notice.",
    },
  });
  const SEMINAR = l({
    fr: {
      title: "Séminaire d’équipe",
      ask: "Aide-moi à organiser le séminaire d’équipe.",
      intro: "Deux précisions avant de préparer le programme.",
      hint: "Répondez au questionnaire ci-dessous.",
      questions: [
        { q: "Combien de participants attendez-vous ?", options: ["Moins de 10", "10 à 30", "Plus de 30"] },
        {
          q: "Quels formats souhaitez-vous ?",
          options: ["Ateliers", "Conférences", "Visite de site"],
          multi: true,
        },
      ],
      answer:
        "C’est noté : une journée pour 10 à 30 personnes, avec **deux ateliers** le matin et la **visite du site** l’après-midi.",
    },
    en: {
      title: "Team seminar",
      ask: "Help me organize the team seminar.",
      intro: "Two details before I prepare the program.",
      hint: "Please answer the questions below.",
      questions: [
        { q: "How many people do you expect?", options: ["Fewer than 10", "10 to 30", "More than 30"] },
        { q: "Which formats would you like?", options: ["Workshops", "Talks", "Site visit"], multi: true },
      ],
      answer:
        "Noted: one day for 10 to 30 people, with **two workshops** in the morning and the **site visit** in the afternoon.",
    },
  });
  const SALES = l({
    fr: {
      title: "Ventes du trimestre",
      ask: "Trace les ventes : juillet 120, août 98, septembre 143",
      chart: "Ventes par mois (k€)",
      month: "mois",
      sales: "ventes",
      months: ["Juillet", "Août", "Septembre"],
      before: "Les ventes repartent à la hausse : septembre dépasse juillet de 19 %.",
      after: "Le creux d’août reste à expliquer.",
    },
    en: {
      title: "Quarterly sales",
      ask: "Plot the sales: July 120, August 98, September 143",
      chart: "Sales per month (€k)",
      month: "month",
      sales: "sales",
      months: ["July", "August", "September"],
      before: "Sales are rising again: September is 19% above July.",
      after: "The dip in August is still to be explained.",
    },
  });

  return {
    open,
    clips: [
      {
        name: "chat-tools",
        frame: THREAD,
        async prepare(stage) {
          await openStored(stage, WIKI.backup[0], { tools: [stage.wikiTool] });
          stage.core.llm.scripter(
            ...wikiTurn(
              WIKI.backup,
              {
                contenu: l({
                  fr: "La sauvegarde mensuelle se fait en **trois étapes** :\n\n1. La lancer le premier lundi du mois\n2. Vérifier le rapport reçu par courriel\n3. Ranger la copie externe au coffre",
                  en: "The monthly backup takes **three steps**:\n\n1. Start it on the first Monday of the month\n2. Check the report received by email\n3. Store the external copy in the safe",
                }),
                tokParS: 120,
              },
              l({ fr: "La page existe, je la lis.", en: "The page exists, I am reading it." }),
            ),
          );
          await stage.page
            .locator(INPUT)
            .last()
            .fill(
              l({
                fr: "Quelle est la procédure de sauvegarde mensuelle ?",
                en: "What is the monthly backup procedure?",
              }),
            );
        },
        async play({ page }) {
          await page.locator(chat.send).last().click();
          await chat.answered(page);
        },
      },
      {
        name: "chat-tools-detail",
        frame: THREAD,
        async prepare(stage) {
          await openStored(stage, WIKI.restore[0], { tools: [stage.wikiTool] });
          stage.core.llm.scripter(
            ...wikiTurn(
              WIKI.restore,
              l({
                fr: "Démarrez le poste sur la clé de secours, puis choisissez la sauvegarde la plus récente.",
                en: "Start the workstation from the rescue key, then choose the most recent backup.",
              }),
            ),
          );
          await chat.turn(
            stage.page,
            l({ fr: "Comment restaurer un poste ?", en: "How do I restore a workstation?" }),
          );
        },
        async play({ page }, { pause }) {
          await pause(300);
          await page.locator("[data-ligne-etapes]").last().click();
          const steps = page.locator("[data-etapes] ol").last();
          await steps.waitFor();
          await pause(500);
          await steps.getByRole("button", { name: "read_page" }).first().click();
          await steps.getByText(t("chat:tools.card.result")).first().waitFor();
          await pause(400);
        },
      },
      {
        name: "chat-task-list",
        frame: BOTTOM,
        async prepare(stage) {
          const { core, page } = stage;
          await openStored(stage, SITE.title, { tools: [stage.wikiTool] });
          const status = ["completed", "in_progress", "pending", "pending"];
          core.llm.scripter(
            {
              appels: [
                {
                  nom: "todowrite",
                  args: { todos: SITE.tasks.map((content, i) => ({ content, status: status[i] })) },
                },
              ],
            },
            SITE.answer,
          );
          await chat.turn(page, SITE.ask);
          await page.locator("[data-puce-taches]").waitFor();
        },
        async play({ page }, { pause }) {
          await pause(400);
          await page.locator("[data-puce-taches]").click();
          await page.locator("[data-todo-flyout] ul li").first().waitFor();
          await pause(400);
          await page.locator("[data-todo-flyout] ul li", { hasText: SITE.tasks[1] }).hover();
          await pause(400);
        },
      },
      {
        name: "chat-questions",
        frame: BOTTOM,
        max: 7,
        async prepare(stage) {
          const { core, page } = stage;
          await chat.open(stage);
          core.llm.scripterTitre(SEMINAR.title);
          core.llm.scripter(
            { contenu: SEMINAR.intro, appels: [{ nom: "ask_user", args: { questions: SEMINAR.questions } }] },
            SEMINAR.hint,
          );
          await chat.turn(page, SEMINAR.ask);
          await page.locator(".elpis-ask-opt:visible").first().waitFor();
          core.llm.scripter(SEMINAR.answer);
        },
        async play({ page }, { pause }) {
          const [people, formats] = SEMINAR.questions;
          const option = (text) => page.locator(".elpis-ask-opt:visible", { hasText: text });
          const next = page.locator("button.elpis-ask-btn-p:visible");
          await pause(400);
          await option(people.options[1]).click();
          await pause(400);
          await next.click();
          await page
            .locator(".elpis-ask-etape:visible", {
              hasText: t("chat:page.questionnaire.step", { n: 2, total: 2 }),
            })
            .waitFor();
          await pause(400);
          await option(formats.options[0]).click();
          await pause(250);
          await option(formats.options[2]).click();
          await pause(400);
          await next.click();
          await chat.answered(page);
          await pause(300);
        },
      },
      {
        name: "chat-context",
        frame: BOTTOM,
        async prepare(stage) {
          const { core, api, page } = stage;
          const messages = PROJECT.exchanges.flatMap(([q, a]) => [
            { role: "user", content: q },
            { role: "assistant", content: a },
          ]);
          const id = await storeChat(api, PROJECT.title, PROJECT.exchanges);
          // Last turn through the API: the engine reports a context almost full, which the core stores.
          core.llm.scripter({
            contenu: PROJECT.answer,
            usage: { prompt_tokens: 29800, completion_tokens: 90, total_tokens: 29890 },
          });
          await apiTurn(stage, id, [...messages, { role: "user", content: PROJECT.ask }]);
          await chat.open(stage, id);
          await page.locator("[data-alerte-compacter]").waitFor();
          core.llm.scripter({ contenu: PROJECT.compacted, attenteMs: 700, tokParS: 150 });
        },
        async play({ page }, { pause }) {
          await page.locator("[data-contexte-jetons]").hover();
          await pause(400);
          await page.locator("[data-alerte-compacter]").click();
          await page.locator("[data-compaction-marker].is-running").waitFor();
          await page.locator(".elpis-msg-notice [data-compaction-marker]").waitFor({ timeout: 20000 });
          await page.locator("[data-alerte-contexte]").waitFor({ state: "detached" });
          await pause(300);
        },
      },
      {
        name: "chat-plan-mode",
        frame: BOTTOM,
        max: 7,
        async prepare(stage) {
          const [question, answer] = l({
            fr: [
              "Nous quittons l’ancien serveur de messagerie cet hiver.",
              "Entendu. Dites-moi quand vous voulez préparer la bascule.",
            ],
            en: [
              "We are leaving the old mail server this winter.",
              "Understood. Tell me when you want to prepare the switchover.",
            ],
          });
          await openStored(stage, l({ fr: "Messagerie", en: "Email" }), { exchanges: [[question, answer]] });
          await stage.page.getByText(answer).waitFor();
          stage.core.llm.scripter(
            l({
              fr: "**Plan de migration**\n\n1. Inventorier les boîtes et les alias\n2. Tester sur cinq comptes volontaires\n3. Basculer service par service\n4. Contrôler les envois le lendemain",
              en: "**Migration plan**\n\n1. List the mailboxes and the aliases\n2. Test on five volunteer accounts\n3. Switch over one department at a time\n4. Check outgoing mail the next day",
            }),
          );
        },
        async play({ page }, { pause }) {
          const input = page.locator(INPUT).last();
          await pause(300);
          await page.locator("[data-catalogue-plus]").last().click();
          await page.locator("[data-catalogue-plan]").waitFor();
          await pause(400);
          await page.locator("[data-catalogue-plan]").click();
          await page.locator("[data-plan-chip]").waitFor();
          await pause(300);
          await input.click();
          await input.pressSequentially(l({ fr: "Prépare la migration", en: "Prepare the migration" }), {
            delay: 20,
          });
          await pause(200);
          await page.locator(chat.send).last().click();
          await chat.answered(page);
          await page.getByText(t("chat:core.flow.plan_done")).waitFor();
          await pause(300);
        },
      },
      {
        name: "chat-background-jobs",
        frame: BOTTOM,
        async prepare(stage) {
          const { api, page, internal } = stage;
          const start = { label: "tests", command: "npm test", wake_on: ["exit"] };
          await api.req("PUT", "/api/settings", { chat_workflow: "timeline" });
          const id = await storeChat(api, l({ fr: "Tests du portail", en: "Portal tests" }));
          const job = await heldTurn(
            stage,
            id,
            l({
              fr: "Lance les tests du portail en tâche de fond.",
              en: "Run the portal tests in the background.",
            }),
            l({
              fr: "Les tests tournent en tâche de fond : je vous préviens dès qu’ils sont terminés.",
              en: "The tests are running in the background: I will tell you as soon as they are done.",
            }),
            () => internal.lancer(id, start),
          );
          // The shell_job call and its result in the tool history of the answer, as after a real start.
          const { messages, title } = await api.req("GET", `/api/saved/chats/${id}`);
          const answer = messages.findLastIndex((m) => m.role === "assistant");
          messages[answer] = {
            ...messages[answer],
            tool_history: [
              {
                role: "assistant",
                content: "",
                tool_calls: [
                  {
                    id: "call-tests",
                    type: "function",
                    function: { name: "shell_job", arguments: JSON.stringify({ action: "start", ...start }) },
                  },
                ],
              },
              {
                role: "tool",
                tool_call_id: "call-tests",
                content: JSON.stringify({
                  success: true,
                  job_id: job,
                  pid: 4242,
                  state: "running",
                  log: `.bg/job-${job}.log`,
                  wake_on: ["exit"],
                  active_jobs: 1,
                  max_jobs: 3,
                }),
              },
            ],
          };
          await api.req("PUT", `/api/saved/chats/${id}/save-messages`, { title, messages });
          await chat.open(stage, id);
          await page.locator("[data-dock-onglet]").waitFor();
        },
        async play({ page }, { pause }) {
          await pause(400);
          await page.locator("[data-dock-onglet]").click();
          await page.locator("[data-dock-ligne]").first().waitFor();
          await pause(400);
          await page.locator("[data-dock-ligne]").first().hover();
          await pause(400);
          await page.locator("[data-dock-arreter]").first().click();
          await page.locator('[data-dock-ligne="arrete"]').waitFor({ timeout: 15000 });
          await page.getByText(t("chat:jobs.stopped", { count: 1 })).waitFor();
          await pause(400);
        },
      },
      {
        name: "agents-turn-on",
        async prepare(stage) {
          await stage.api.req("PUT", "/api/settings", { agents_enabled: false });
          await chat.open(stage);
        },
        async play({ page }, { pause }) {
          const agents = page.locator(`[role="region"][aria-label=${quoted(t("agents:page.region"))}]`);
          const entry = page.locator(
            `[role="menu"][aria-label=${quoted(t("chat:page.more_menu.label"))}] [role="menuitem"][data-precharge="agents"]:visible`,
          );
          await pause(300);
          await page.locator("aside.elpis-slide-panel button[data-menu-plus]:visible").first().click();
          await entry.waitFor();
          await pause(400);
          await entry.click();
          await agents.locator('[data-agent-card="explore"]').waitFor();
          await pause(400);
          await agents.locator("label:has([data-agents-global])").click();
          await agents
            .locator("[data-agents-global-etat]", { hasText: t("agents:page.global_state.on") })
            .waitFor();
          await pause(400);
        },
      },
      {
        name: "agents-follow",
        max: 9,
        async prepare(stage) {
          const { core, api, page } = stage;
          const [title] = WIKI.remote;
          await api.req("PUT", "/api/settings", { agents_enabled: true, chat_workflow: "timeline" });
          await openStored(stage, title);
          core.llm.scripter(
            {
              contenu: l({
                fr: "Je confie la recherche à l’agent documentaliste.",
                en: "I am handing the search over to the librarian agent.",
              }),
              appels: [
                {
                  nom: "task",
                  args: {
                    description: l({
                      fr: "trouver la règle de télétravail",
                      en: "find the remote work rule",
                    }),
                    prompt: l({
                      fr: "Cherche dans le wiki interne la règle de télétravail et rapporte le nombre de jours autorisés.",
                      en: "Search the internal wiki for the remote work rule and report how many days are allowed.",
                    }),
                    subagent_type: LIBRARIAN.name,
                  },
                },
              ],
            },
            {
              appels: [{ nom: "search_pages", args: { query: l({ fr: "télétravail", en: "remote work" }) } }],
              attenteMs: 500,
            },
            { appels: [{ nom: "read_page", args: { title } }], attenteMs: 400 },
            {
              contenu: `Status: done\n\n${l({ fr: `Page « ${title} » : deux jours de télétravail par semaine, fixés avec le responsable.`, en: `Page “${title}”: two remote days a week, agreed with the manager.` })}`,
              attenteMs: 400,
            },
            l({
              fr: "La charte autorise **deux jours de télétravail par semaine**, à fixer avec votre responsable.",
              en: "The policy allows **two remote days a week**, to be agreed with your manager.",
            }),
          );
          await page
            .locator(INPUT)
            .last()
            .fill(
              l({
                fr: "Combien de jours de télétravail sont autorisés ?",
                en: "How many remote days are allowed?",
              }),
            );
        },
        async play({ page }, { pause }) {
          const win = page.locator("[data-modale-agent]");
          await page.locator(chat.send).last().click();
          await page.locator("[data-dock-onglet]").click();
          await page.locator('[data-dock-genre="agent"] [data-dock-oeil]').first().click();
          await win.waitFor();
          await win.getByText(t("chat:modals.agent.handed_back")).waitFor({ timeout: 40000 });
          await pause(400);
          await win
            .locator("button[aria-expanded]", { hasText: t("chat:tools.steps.count", { count: 2 }) })
            .click();
          await win.getByText("read_page").last().waitFor();
          await pause(400);
          await win.locator(`button[title=${quoted(t("common:actions.close"))}]`).click();
          await win.waitFor({ state: "detached" });
          await page.waitForSelector(chat.stop, { state: "detached", timeout: 40000 });
          await page.locator('[data-dock-ligne="fini"][data-dock-genre="agent"]').first().waitFor();
          await pause(400);
        },
      },
      {
        name: "chat-chart",
        frame: THREAD_ONLY,
        async prepare(stage) {
          const { core, page } = stage;
          await openStored(stage, SALES.title, { tools: ["chart"] });
          const data = SALES.months.map((m, i) => ({ [SALES.month]: m, [SALES.sales]: [120, 98, 143][i] }));
          // As a real model would, the answer quotes the `!<id>` handle the chart tool returned.
          core.llm.scripter(
            { appels: [{ nom: "chart_bar", args: { title: SALES.chart, data, show_values: true } }] },
            (d) => ({
              contenu: `${SALES.before}\n\n${(String((d.messages || []).filter((m) => m.role === "tool").pop()?.content).match(/!([0-9a-f]{12})/) || [""])[0]}\n\n${SALES.after}`,
            }),
          );
          await page.locator(INPUT).last().fill(SALES.ask);
        },
        async play({ page }, { pause }) {
          await page.locator(chat.send).last().click();
          await chat.answered(page);
          await page.locator(".chart-render canvas, .chart-render svg").first().waitFor({ timeout: 30000 });
          await pause(400);
          await page
            .locator(`.chart-render button:has-text(${quoted(t("chat:charts.line"))})`)
            .first()
            .click();
          await pause(400);
        },
      },
    ],
  };
};
