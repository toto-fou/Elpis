// SPDX-License-Identifier: MIT
/** tools/demo/scenes/presentation.mts — README presentation: chart and memory in the chat, then a fix written live in the sandbox editor and the tests run. */
import type { Page } from "playwright-core";

import { click, moveTo, pause, scroll, sweep, typeText } from "../cursor.mts";
import type { Scenario, Scene } from "../engine.mts";
import { label, type Lang } from "../language.mts";
import { FIXED_INIT, FIXED_SEARCH, seed, THURSDAY_INIT, THURSDAY_SEARCH } from "./project.mts";

const INDEX = "search-service/search_service/index.py";
const LATENCY = [182, 176, 190, 412, 398, 405, 401] as const;
/** Age in hours of the chats of the side list. */
const HOURS_AGO = [2, 5, 27, 30, 52, 76, 98, 260] as const;

interface Texts {
  /** Side list, a team that already works with Elpis: title, question, answer. */
  chats: readonly (readonly [string, string, string])[];
  title: string;
  chartPrompt: string;
  fixPrompt: string;
  chart: { title: string; baseline: string; day: string; days: readonly string[] };
  memory: { title: string; content: string };
  /** What the model thinks before each step of the first turn, then of the second. */
  charting: readonly [string, string, string];
  fixing: readonly [string, string, string, string, string, string];
  /** Answers; `{{chart}}` is the reference of the chart, last: the application draws it at the end of the message. */
  report: string;
  fixed: string;
}

const TEXTS: Readonly<Record<Lang, Texts>> = {
  en: {
    chats: [
      [
        "Postgres connection pool sizing",
        "How big should the connection pool be for 4 API replicas on a 16-core Postgres?",
        "Start around 20 connections per replica and watch wait time; past ~2x the core count, Postgres gets slower, not faster.",
      ],
      [
        "Review: rate limiter middleware",
        "Review the token bucket in middleware/ratelimit.ts.",
        "Two issues: the refill uses wall-clock time (use a monotonic clock) and the bucket map never evicts idle clients.",
      ],
      [
        "Flaky test in payments suite",
        "test_refund_webhook fails about one run in ten on CI. Why?",
        "It asserts on a timestamp rounded to the second; when the webhook lands across a second boundary the comparison fails.",
      ],
      [
        "Release notes for v2.3",
        "Draft the release notes for v2.3 from the merged PRs.",
        "Highlights: streaming exports, SSO group mapping, 30% faster cold start. Breaking: the v1 export endpoint is removed.",
      ],
      [
        "Shrink the API Docker image",
        "Our API image is 1.4 GB. How do we shrink it?",
        "Multi-stage build, a slim runtime base and no dev dependencies in the final stage: about 210 MB.",
      ],
      [
        "On-call summary, week 42",
        "Summarize last week's pages from the on-call log.",
        "Seven pages, five from the queue backlog alert, two disk-space warnings on the build runners.",
      ],
      [
        "Migrate cron jobs to routines",
        "Which of our cron jobs can move to Elpis routines?",
        "The nightly report, the cache warmup and the stale-branch cleanup; the backup job should stay on the host.",
      ],
      [
        "Grafana alert for queue backlog",
        "Write a Grafana alert for the job queue backlog.",
        "Alert when the oldest message is older than 5 minutes for 10 minutes, rather than on the queue length.",
      ],
    ],
    title: "Search latency regression",
    chartPrompt:
      "Here is this week's p95 latency of our search API, in ms: Mon 182, Tue 176, Wed 190, Thu 412, " +
      "Fri 398, Sat 405, Sun 401. Chart it and tell me what happened.",
    fixPrompt: "Find what changed in search-service on Thursday and fix it, then run the tests.",
    chart: {
      title: "Search API p95 latency, this week",
      baseline: "Baseline",
      day: "day",
      days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    },
    memory: {
      title: "Remembering the search API latency baseline",
      content: "Search API p95 baseline is ~183 ms (Mon-Wed); a regression started on Thursday.",
    },
    charting: [
      "Seven daily p95 values: Mon to Wed around 180-190 ms, then above 395 ms from Thursday on. " +
        "A line chart with the baseline drawn makes the step obvious.",
      "Worth remembering the baseline for later comparisons.",
      "Quantify the jump and say what it points to.",
    ],
    fixing: [
      "The regression starts on Thursday. Check the commit history of search-service.",
      "Jordan's commit on Thursday, 'Pick up documents added after startup', is the only change that day.",
      "Found it: search() now calls self._build() on every query, so each search re-indexes every document. " +
        "Build the index once, and keep it up to date in add().",
      "Now search() can read the cached postings.",
      "Run the test suite.",
      "Tests pass. Summarize the cause and the fix.",
    ],
    report:
      "p95 latency of the search API **more than doubled on Thursday** and has stayed there since.\n\n" +
      "| Period | p95 | vs. baseline |\n|---|---:|---:|\n| Mon-Wed | ~183 ms | |\n| Thu-Sun | ~404 ms | +121% |\n\n" +
      "**What likely happened:** a step that starts on one day and never recovers points to something " +
      "shipped on Thursday, not to load, which would grow gradually.\n\n" +
      "Here is the week against the 183 ms baseline:\n\n{{chart}}",
    fixed:
      "Fixed. Thursday's commit *Pick up documents added after startup* made `search()` call `_build()` on every " +
      "query, so each search re-indexed every document: that is the jump on the chart.\n\n" +
      "- `__init__` builds the index once again.\n" +
      "- `add()` updates the postings, so new documents are still found.\n" +
      "- `search()` reads the cached postings.\n\n" +
      "Tests: **3 passed**, including `test_search_stays_fast`.",
  },
  fr: {
    chats: [
      [
        "Taille du pool de connexions Postgres",
        "Quelle taille de pool pour 4 réplicas d'API sur un Postgres à 16 cœurs ?",
        "Commencez vers 20 connexions par réplica et surveillez l'attente ; au-delà d'environ 2 fois le nombre de cœurs, Postgres ralentit.",
      ],
      [
        "Relecture : limiteur de débit",
        "Relis le seau à jetons de middleware/ratelimit.ts.",
        "Deux points : le remplissage suit l'horloge murale (prenez une horloge monotone) et la table n'oublie jamais les clients inactifs.",
      ],
      [
        "Test instable des paiements",
        "test_refund_webhook échoue environ une fois sur dix en CI. Pourquoi ?",
        "Il compare un horodatage arrondi à la seconde ; quand le webhook arrive à cheval sur deux secondes, la comparaison échoue.",
      ],
      [
        "Notes de version 2.3",
        "Rédige les notes de la version 2.3 à partir des PR fusionnées.",
        "À retenir : exports en continu, groupes SSO, démarrage 30 % plus rapide. Rupture : l'ancien export v1 est retiré.",
      ],
      [
        "Alléger l'image Docker de l'API",
        "Notre image d'API pèse 1,4 Go. Comment la réduire ?",
        "Construction en plusieurs étapes, base d'exécution légère, aucune dépendance de développement à la fin : environ 210 Mo.",
      ],
      [
        "Bilan d'astreinte, semaine 42",
        "Résume les alertes de la semaine dernière à partir du journal d'astreinte.",
        "Sept alertes : cinq sur la file d'attente, deux sur l'espace disque des machines de construction.",
      ],
      [
        "Passer les crons en routines",
        "Lesquels de nos crons peuvent devenir des routines Elpis ?",
        "Le rapport de nuit, le préchauffage du cache et le ménage des branches ; la sauvegarde doit rester sur l'hôte.",
      ],
      [
        "Alerte Grafana sur la file",
        "Écris une alerte Grafana pour le retard de la file de jobs.",
        "Alertez quand le plus ancien message dépasse 5 minutes pendant 10 minutes, plutôt que sur la longueur de la file.",
      ],
    ],
    title: "Latence de la recherche",
    chartPrompt:
      "Voici la latence p95 de notre API de recherche cette semaine, en ms : lun 182, mar 176, mer 190, " +
      "jeu 412, ven 398, sam 405, dim 401. Trace la courbe et dis-moi ce qui s'est passé.",
    fixPrompt: "Trouve ce qui a changé jeudi dans search-service et corrige-le, puis lance les tests.",
    chart: {
      title: "Latence p95 de l'API de recherche, cette semaine",
      baseline: "Référence",
      day: "jour",
      days: ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"],
    },
    memory: {
      title: "Je retiens la latence de référence de la recherche",
      content:
        "Latence p95 de référence de l'API de recherche : ~183 ms (lun-mer) ; régression depuis jeudi.",
    },
    charting: [
      "Sept valeurs p95 : de lundi à mercredi autour de 180-190 ms, puis plus de 395 ms à partir de jeudi. " +
        "Une courbe avec la référence tracée rend la marche évidente.",
      "La référence servira aux prochaines comparaisons : autant la retenir.",
      "Chiffrer le saut et dire ce qu'il indique.",
    ],
    fixing: [
      "La régression commence jeudi. Regarder l'historique des commits de search-service.",
      "Le commit de Jordan, jeudi, « Pick up documents added after startup », est le seul changement du jour.",
      "Trouvé : search() appelle self._build() à chaque requête, donc chaque recherche réindexe tous les documents. " +
        "Construire l'index une fois et le tenir à jour dans add().",
      "search() peut maintenant lire l'index en mémoire.",
      "Lancer la suite de tests.",
      "Les tests passent. Résumer la cause et le correctif.",
    ],
    report:
      "La latence p95 de l'API de recherche a **plus que doublé jeudi** et n'est pas redescendue.\n\n" +
      "| Période | p95 | écart |\n|---|---:|---:|\n| lun-mer | ~183 ms | |\n| jeu-dim | ~404 ms | +121 % |\n\n" +
      "**Cause probable :** une marche nette, sans retour, indique une mise en production de jeudi, " +
      "pas la charge, qui monterait peu à peu.\n\n" +
      "Voici la semaine face à la référence de 183 ms :\n\n{{chart}}",
    fixed:
      "Corrigé. Le commit de jeudi *Pick up documents added after startup* faisait appeler `_build()` par `search()` à " +
      "chaque requête : chaque recherche réindexait tous les documents, d'où le saut de la courbe.\n\n" +
      "- `__init__` construit de nouveau l'index une seule fois.\n" +
      "- `add()` met l'index à jour : les nouveaux documents sont toujours trouvés.\n" +
      "- `search()` lit l'index en mémoire.\n\n" +
      "Tests : **3 réussis**, dont `test_search_stays_fast`.",
  },
};

function scenario(x: Texts): Scenario {
  const git = (action: object) => ({ name: "git_query", args: { repo: "search-service", ...action } });
  const edit = (old_str: string, new_str: string) => ({
    name: "edit_file",
    args: { path: INDEX, action: "str_replace", old_str, new_str },
  });
  const chart = {
    title: x.chart.title,
    x: x.chart.day,
    y: ["p95"],
    unit: "ms",
    lines: [{ value: 183, label: x.chart.baseline }],
    data: LATENCY.map((p95, i) => ({ [x.chart.day]: x.chart.days[i], p95 })),
  };
  const note = { action: "add", store: "memory", content: x.memory.content, title: x.memory.title };
  const tests = { command: "cd search-service && python3 -m pytest -q", timeout_sec: 60 };
  return {
    title: x.title,
    turns: [
      {
        prompt: x.chartPrompt,
        steps: [
          { thinking: x.charting[0], tool: { name: "chart_line", args: chart } },
          { thinking: x.charting[1], tool: { name: "memory", args: note } },
          { thinking: x.charting[2], text: x.report },
        ],
      },
      {
        prompt: x.fixPrompt,
        steps: [
          { thinking: x.fixing[0], tool: git({ action: "log", max_count: 5 }) },
          { thinking: x.fixing[1], tool: git({ action: "show", target: "HEAD" }) },
          { thinking: x.fixing[2], tool: edit(THURSDAY_INIT, FIXED_INIT) },
          { thinking: x.fixing[3], tool: edit(THURSDAY_SEARCH, FIXED_SEARCH) },
          { thinking: x.fixing[4], tool: { name: "execute_shell", args: tests } },
          { thinking: x.fixing[5], text: x.fixed },
        ],
      },
    ],
  };
}

export function scene(lang: Lang): Scene {
  const x = TEXTS[lang];
  /** End of generation: the composer goes from its waiting text back to its usual one. */
  async function generationDone(page: Page): Promise<void> {
    for (const key of ["chat:page.composer_input.streaming_placeholder", "chat:core.composer.placeholder"])
      await page.waitForFunction(
        (text) => document.querySelector("textarea")?.placeholder.startsWith(text),
        label(lang, key),
        { timeout: 90_000 },
      );
  }
  return {
    seed,
    // Home page with the logo of the application rather than the animated mascot (administration setting).
    config: { welcome: { scene: { mascottes_on: false } } },
    conversations: x.chats.map(([title, question, answer], i) => ({
      title,
      question,
      answer,
      hoursAgo: HOURS_AGO[i]!,
    })),
    scenario: scenario(x),
    // “New chat” applies the tools ticked by default (files, shell, Git, charts, memory).
    async before(page) {
      await page
        .getByRole("button", { name: label(lang, "chat:page.sidebar.new_chat") })
        .first()
        .click();
      await page.locator("textarea").first().waitFor();
    },
    async play(page) {
      await click(page, page.locator("textarea").first());
      await typeText(page, x.chartPrompt);
      await pause(page, 400);
      await page.keyboard.press("Enter");
      await moveTo(page, 1300, 560);
      await page.locator(".chart-render, .chart-render-error").first().waitFor({ timeout: 60_000 });
      if (await page.locator(".chart-render-error").count()) throw new Error("chart in error");
      await pause(page, 700);
      const card = page.locator(".chart-render").first();
      const shown = (await card.boundingBox())!;
      // The chart arrives below the visible part: brought up above the composer (about 150 px at the bottom).
      const hidden = shown.y + shown.height - 900 + 150;
      if (hidden > 0) await scroll(page, hidden, 800);
      await pause(page, 300);
      // Sweep of the curve up to Thursday's peak (4th of the 7 points, between 8% and 91% of the card's width).
      const b = (await card.boundingBox())!;
      await moveTo(page, b.x + b.width * 0.08, b.y + b.height * 0.45);
      await sweep(page, b.x + b.width * 0.494, b.y + b.height * 0.45, 1300);
      await pause(page, 1200);

      // The list of chats folds for the editor, that the first change of the agent opens on the file.
      const collapse = label(lang, "chat:page.sidebar.collapse_panel");
      await click(page, page.locator(`button[title=${JSON.stringify(collapse)}]:visible`).first());
      await pause(page, 500);
      await click(page, page.locator("textarea").first());
      await typeText(page, x.fixPrompt);
      await pause(page, 300);
      await page.keyboard.press("Enter");
      await moveTo(page, 1250, 760);
      await generationDone(page);
      await pause(page, 3000);
    },
  };
}
