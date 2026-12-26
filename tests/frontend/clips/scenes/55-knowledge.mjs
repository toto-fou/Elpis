// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/55-knowledge.mjs — clips of what the account knows: skills (library, pinned from the chat, created), long-term memory and saved prompts */
import { INPUT, THREAD, chatPage, storeChat } from "../lib/chat.mjs";
import { backToStart, parkPointer, quoted } from "../lib/recording.mjs";
import { settingsWindow } from "../lib/settings.mjs";

/** Settings window, framed as in the clips of Settings. */
const WINDOW = [192, 76, 896, 560];

const TEXTS = {
  fr: {
    skills: [
      {
        name: "deploiement-preprod",
        tags: "deploiement, preprod",
        description:
          "Déployer l’application en préproduction : construction, migration de la base, vérifications.",
        body: "# Déployer en préproduction\n\n1. Construire l’image depuis la branche `release`.\n2. Lancer la migration de la base.\n3. Vérifier la page de santé, puis prévenir l’équipe.\n",
      },
      {
        name: "compte-rendu-incident",
        tags: "incident",
        description: "Rédiger le compte rendu d’un incident : chronologie, cause, actions correctives.",
        body: "# Compte rendu d’incident\n\n1. Chronologie, heure par heure.\n2. Cause retenue.\n3. Actions correctives, avec responsable et échéance.\n",
      },
    ],
    step: "Lancer la migration de la base.",
    onCall: {
      name: "prise-astreinte",
      description: "Prendre l’astreinte réseau : contrôles du lundi.",
      body: "# Prise d’astreinte\n\n1. Lire le journal de la semaine.\n2. Contrôler les liaisons dans la supervision.\n3. Vérifier le téléphone d’astreinte.\n",
    },
    profile: [
      "Administratrice réseau, responsable des pare-feu et des VPN des sites.",
      "Préfère des réponses courtes, avec les commandes à exécuter.",
    ],
    notes: [
      "Fenêtre de maintenance : le jeudi de 20 h à 22 h.",
      "Les certificats des tunnels IPsec sont renouvelés chaque année en mars.",
    ],
    fact: "L’astreinte réseau change le lundi à 9 h.",
    remember: "Retiens que l’astreinte réseau change le lundi à 9 h.",
    remembered:
      "C’est noté : l’astreinte réseau change le lundi à 9 h. Je m’en souviendrai dans nos prochaines conversations.",
    rememberTitle: "Astreinte réseau",
    entry: "Assure l’astreinte réseau une semaine sur quatre.",
    entryPart: "astreinte réseau",
    meeting: "Réunion d’exploitation",
    request:
      "Rédige le compte rendu de la réunion à partir de mes notes : décisions prises, actions avec responsable et échéance, points en suspens.",
    reply:
      "Voici le compte rendu.\n\n**Décisions**\n\n- La migration du pare-feu de Lyon est fixée au jeudi 12.\n\n**Actions**\n\n- Préparer le plan de retour arrière — équipe réseau, avant mardi.\n\n**Points en suspens**\n\n- Le budget des liaisons de secours reste à valider.",
    replyStart: "Voici le compte rendu.",
    prompt: "Compte rendu de réunion",
  },
  en: {
    skills: [
      {
        name: "deploy-to-staging",
        tags: "deployment, staging",
        description: "Deploy the application to staging: build, database migration, checks.",
        body: "# Deploy to staging\n\n1. Build the image from the `release` branch.\n2. Run the database migration.\n3. Check the health page, then tell the team.\n",
      },
      {
        name: "incident-report",
        tags: "incident",
        description: "Write an incident report: timeline, cause, corrective actions.",
        body: "# Incident report\n\n1. Timeline, hour by hour.\n2. Cause found.\n3. Corrective actions, with an owner and a due date.\n",
      },
    ],
    step: "Run the database migration.",
    onCall: {
      name: "on-call-handover",
      description: "Take over the network on-call duty: Monday checks.",
      body: "# On-call handover\n\n1. Read the log of the week.\n2. Check the links in the monitoring.\n3. Check the on-call phone.\n",
    },
    profile: [
      "Network administrator, in charge of the firewalls and the VPNs of the sites.",
      "Prefers short answers, with the commands to run.",
    ],
    notes: [
      "Maintenance window: Thursday, 8 pm to 10 pm.",
      "The certificates of the IPsec tunnels are renewed every year in March.",
    ],
    fact: "The network on-call duty changes on Monday at 9 am.",
    remember: "Remember that the network on-call duty changes on Monday at 9 am.",
    remembered:
      "Noted: the network on-call duty changes on Monday at 9 am. I will remember it in our next chats.",
    rememberTitle: "Network on-call duty",
    entry: "On network on-call duty one week out of four.",
    entryPart: "one week out of four",
    meeting: "Operations meeting",
    request:
      "Write the minutes of the meeting from my notes: decisions made, actions with an owner and a due date, open points.",
    reply:
      "Here are the minutes.\n\n**Decisions**\n\n- The Lyon firewall is migrated on Thursday the 12th.\n\n**Actions**\n\n- Prepare the rollback plan — network team, before Tuesday.\n\n**Open points**\n\n- The budget of the backup links is still to be approved.",
    replyStart: "Here are the minutes.",
    prompt: "Meeting minutes",
  },
};

export default (tools) => {
  const { t, l, openStage } = tools;
  const text = l(TEXTS);
  const chat = chatPage(tools);
  const settings = settingsWindow(tools);
  const SKILLS = `div[aria-label=${quoted(t("skills:tab.region"))}]`;
  const [DEPLOY] = text.skills;

  // Empties the account for these clips: their chats, its own skills, prompts and memory.
  async function empty({ api, core }) {
    const kept = new Set(core.chats.map((c) => c.id));
    for (const c of (await api.req("GET", "/api/saved/chats")).items.filter((x) => !kept.has(x.id)))
      await api.req("DELETE", `/api/saved/chats/${c.id}`);
    for (const s of (await api.req("GET", "/api/skills?scope=user")).skills)
      await api.req("DELETE", `/api/skills/${encodeURIComponent(s.name)}?scope=user`);
    for (const p of (await api.req("GET", "/api/prompts")).items)
      await api.req("DELETE", `/api/prompts/${p.id}`);
    for (const store of ["user", "memory"])
      await api.req("PUT", `/api/memory/state/${store}`, { entries: [] });
  }

  // Leaves the open chat, empties the account, puts what the clip needs, then reloads the home page.
  async function setUp(stage, { skills = false, memory = false } = {}) {
    const { api, page } = stage;
    await chat.home(page);
    await empty(stage);
    if (skills) for (const s of text.skills) await api.req("POST", "/api/skills", { scope: "user", ...s });
    await api.req("PUT", "/api/settings", { memory_enabled: memory });
    if (memory) {
      await api.req("PUT", "/api/memory/state/user", { entries: text.profile });
      await api.req("PUT", "/api/memory/state/memory", { entries: text.notes });
    }
    await backToStart(stage);
    await chat.home(page);
  }

  return {
    open: () => openStage({ outilsEnProcessus: true }),
    clips: [
      {
        name: "skills-library",
        frame: WINDOW,
        async prepare(stage) {
          await setUp(stage, { skills: true });
          await settings.open(stage.page, t("settings:rail.skills.label"));
          await stage.page.locator(`${SKILLS} [role="tree"]`).first().waitFor();
        },
        async play({ page }, { pause }) {
          await pause(400);
          await page.locator('[data-sous-menu] [data-section="perso"]').click();
          const row = page.locator(SKILLS).getByText(DEPLOY.name, { exact: true }).first();
          await row.waitFor();
          await pause(700);
          await row.click();
          const step = page.locator(SKILLS).getByText(text.step);
          await step.waitFor();
          await pause(400);
          await step.hover();
        },
      },
      {
        name: "skills-pin",
        frame: THREAD,
        prepare: (stage) => setUp(stage, { skills: true }),
        async play({ page }, { pause }) {
          const input = page.locator(INPUT).last();
          await input.click();
          await input.pressSequentially("/", { delay: 20 });
          await page.locator("#slash-list").waitFor();
          await pause(400);
          await input.pressSequentially("dep", { delay: 60 });
          const row = page.locator("li[data-slash-row]", { hasText: DEPLOY.name });
          await row.waitFor();
          await pause(600);
          await row.click();
          const pinned = page.locator(".elpis-compose-card").getByText(DEPLOY.name);
          await pinned.waitFor();
          await pinned.hover();
        },
      },
      {
        name: "skills-create",
        max: 7,
        async prepare(stage) {
          const { page } = stage;
          await setUp(stage, { skills: true });
          await settings.open(page, t("settings:rail.skills.label"), "perso");
          await page.locator(SKILLS).getByText(DEPLOY.name, { exact: true }).first().waitFor();
          await parkPointer(page);
        },
        async play({ page }, { pause }) {
          const skills = page.locator(SKILLS);
          await skills
            .locator(`button:has-text(${quoted(t("skills:tab.new"))})`)
            .first()
            .click();
          const name = skills.locator(`input[placeholder=${quoted(t("skills:form.name_placeholder"))}]`);
          await name.click();
          await name.pressSequentially(text.onCall.name, { delay: 20 });
          const description = skills.locator(
            `input[placeholder=${quoted(t("skills:form.description_placeholder"))}]`,
          );
          await description.click();
          await description.pressSequentially(text.onCall.description, { delay: 20 });
          await skills.locator("textarea").fill(text.onCall.body);
          await pause(400);
          await skills
            .locator(`button:has-text(${quoted(t("common:actions.create"))})`)
            .first()
            .click();
          const created = skills.getByText(text.onCall.name, { exact: true }).first();
          await created.waitFor();
          await created.hover();
        },
      },
      {
        name: "memory",
        prepare: (stage) => setUp(stage, { memory: true }),
        async play({ page }, { pause }) {
          const input = page.locator(INPUT).last();
          await input.click();
          await input.pressSequentially("/memory", { delay: 20 });
          await pause(400);
          await input.press("Enter");
          await page.locator("[data-mem-text]").first().waitFor();
          await pause(400);
          await page.locator("[data-mem-edit]").hover();
        },
      },
      {
        name: "memory-chat",
        frame: THREAD,
        max: 7,
        async prepare(stage) {
          await setUp(stage, { memory: true });
          stage.core.llm.scripterTitre(text.rememberTitle);
          stage.core.llm.scripter(
            { appels: [{ nom: "memory", args: { action: "add", store: "memory", content: text.fact } }] },
            text.remembered,
          );
        },
        async play({ page }, { pause }) {
          const input = page.locator(INPUT).last();
          await input.click();
          await input.pressSequentially(text.remember, { delay: 20 });
          await pause(200);
          await page.locator(chat.send).last().click();
          await chat.answered(page);
          const effect = page.locator("[data-effects] > .elpis-effect .elpis-effect-head").first();
          await effect.waitFor();
          await pause(400);
          await effect.click();
          await page.locator("[data-effect-added]").first().waitFor();
          await page.locator("[data-effect-undo]").first().waitFor();
          await page.locator("[data-effect-added]").first().hover();
        },
      },
      {
        name: "memory-edit",
        frame: WINDOW,
        max: 6,
        async prepare(stage) {
          await setUp(stage, { memory: true });
          await settings.open(stage.page, t("settings:rail.memory.label"));
          await stage.page.locator("[data-mem-text]").first().waitFor();
        },
        async play({ page }, { pause }) {
          await page.locator("[data-mem-edit]").click();
          await page.locator("[data-mem-add-user]").click();
          const entry = page.locator("[data-mem-entry-user]").last();
          await entry.pressSequentially(text.entry, { delay: 20 });
          await pause(300);
          await page.locator("[data-mem-save]").click();
          const added = page.locator("[data-mem-text]", { hasText: text.entryPart });
          await added.waitFor();
          await added.hover();
        },
      },
      {
        name: "prompts-save",
        max: 8,
        async prepare(stage) {
          await setUp(stage);
          const id = await storeChat(stage.api, text.meeting, [[text.request, text.reply]]);
          await chat.open(stage, id);
          await stage.page.getByText(text.replyStart).waitFor();
        },
        async play({ page }, { pause }) {
          await page.getByText(text.request).hover();
          await pause(300);
          await page
            .locator(`button[title=${quoted(t("chat:message.row.save_prompt"))}]`)
            .first()
            .click();
          const box = page.locator('[role="dialog"]', { hasText: t("settings:prompts.save_title") });
          await box.locator("input").pressSequentially(text.prompt, { delay: 20 });
          await pause(200);
          await box.locator(`button:has-text(${quoted(t("common:actions.validate"))})`).click();
          await box.waitFor({ state: "hidden" });
          const input = page.locator(INPUT).last();
          await input.click();
          await input.pressSequentially("/prompt", { delay: 20 });
          await pause(300);
          await input.press("Enter");
          const row = page.locator('[data-slash-level="prompt"] li[data-slash-row]', {
            hasText: text.prompt,
          });
          await row.waitFor();
          await pause(400);
          await row.click();
          await page.waitForFunction(
            (s) => document.querySelector(".elpis-compose-card textarea")?.value === s,
            text.request,
          );
          await input.hover();
        },
      },
    ],
  };
};
