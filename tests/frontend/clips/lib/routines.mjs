// SPDX-License-Identifier: MIT
/** tests/frontend/clips/lib/routines.mjs — stage shared by the routine, MCP and notification clips: a complete installation (tool host included), an account with work chats and routines, their run log */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEPOT } from "../../lib/core-reel.mjs";
import { demarrerFauxMcp } from "../../lib/faux-mcp.mjs";
import { chatPage, storeChat } from "./chat.mjs";
import { backToStart } from "./recording.mjs";

const HOST_FAMILIES = ["fs", "shell", "git", "browser", "office"];
const CORE_FAMILIES = ["chart", "memory", "skill", "todo"];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Database of the throwaway instance, for the rows no route writes. */
export function withDatabase(core, use) {
  const db = new DatabaseSync(path.join(core.dossier, "racine/user_db/app.db"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    return use(db);
  } finally {
    db.close();
  }
}
export const ownerOf = (db, routineId) =>
  db.prepare("SELECT owner_user_id FROM editor_routines WHERE id=?").get(routineId).owner_user_id;

export function routineStage({ t, l, openStage }) {
  const chat = chatPage({ t });
  const local = (categories) => [
    { type: "stdio", name: "Local tools", command: "DEFAULT_LOCAL_PYTHON", filter_categories: categories },
  ];

  const NAMES = l({
    fr: {
      archive: ["Archivage mensuel", "Range les comptes rendus du mois écoulé dans le dossier archives."],
      tickets: ["Point hebdo des tickets", "Résume les tickets ouverts, classés par priorité."],
      watch: [
        "Veille des dépendances",
        "Vérifie les mises à jour des dépendances du projet et résume les changements importants dans un rapport.",
      ],
    },
    en: {
      archive: ["Monthly archive", "Move last month’s minutes to the archive folder."],
      tickets: ["Weekly ticket review", "Summarize the open tickets, sorted by priority."],
      watch: [
        "Dependency watch",
        "Check the project’s dependency updates and sum up the important changes in a report.",
      ],
    },
  });
  const routine = (key, cron, enabled, categories) => ({
    name: NAMES[key][0],
    cron_expr: cron,
    task_prompt: NAMES[key][1],
    enabled,
    mcp_servers: local(categories),
  });
  const ROUTINES = {
    archive: routine("archive", "0 18 1 * *", false, ["fs"]),
    tickets: routine("tickets", "30 8 * * 1", true, ["fs"]),
    watch: routine("watch", "0 7 * * *", true, ["fs", "shell"]),
  };

  /** Chats of the account, oldest first: title, question, answer; the last one is opened by the MCP clips. */
  const CHATS = l({
    fr: [
      [
        "Plan de tests de la version 2.4",
        "Quels parcours faut-il couvrir avant la version 2.4 ?",
        "Trois parcours suffisent pour cette version :\n\n1. Connexion et droits\n2. Import des données clients\n3. Export du rapport mensuel",
      ],
      [
        "Compte rendu du comité de pilotage",
        "Résume les décisions du comité de pilotage.",
        "Le comité a pris **deux décisions** :\n\n- la mise en production est fixée au 2 décembre ;\n- la recette démarre lundi, avec l’équipe support.",
      ],
      [
        "Migration de la base clients",
        "Par quoi commencer pour migrer la base clients ?",
        "Commencez par une **sauvegarde complète**, puis migrez les tables une par une en vérifiant les volumes après chaque étape.",
      ],
    ],
    en: [
      [
        "Test plan for version 2.4",
        "Which journeys should we cover before version 2.4?",
        "Three journeys are enough for this version:\n\n1. Sign-in and permissions\n2. Import of the customer data\n3. Export of the monthly report",
      ],
      [
        "Steering committee minutes",
        "Summarize the decisions of the steering committee.",
        "The committee made **two decisions**:\n\n- the release is set for December 2;\n- acceptance tests start on Monday, with the support team.",
      ],
      [
        "Customer database migration",
        "Where should we start to migrate the customer database?",
        "Start with a **full backup**, then migrate the tables one by one, checking the volumes after each step.",
      ],
    ],
  });

  /** Run log of the daily watch, latest first. */
  const RUNS = l({
    fr: [
      {
        status: "ok",
        ms: 52900,
        input: 7340,
        output: 688,
        report: "rapports/dependances",
        summary:
          "Trois mises à jour, dont un correctif de sécurité.\n\n- **fastify** 5.2.2 → 5.3.0 (sécurité)\n- **vue** 3.5.12 → 3.5.13\n- **zod** 3.23 → 3.24\n\nÀ faire : passer `fastify` en 5.3.0.",
      },
      {
        status: "ok",
        ms: 38400,
        input: 5980,
        output: 471,
        summary: "Rien à signaler : toutes les dépendances sont à jour.",
      },
      {
        status: "error",
        ms: 30000,
        input: 0,
        output: 0,
        summary: "Deux dépendances vérifiées sur neuf.",
        error: "interrupted",
      },
      {
        status: "ok",
        ms: 41200,
        input: 6120,
        output: 512,
        summary: "Deux mises à jour mineures, aucune rupture de compatibilité.",
      },
    ],
    en: [
      {
        status: "ok",
        ms: 52900,
        input: 7340,
        output: 688,
        report: "reports/dependencies",
        summary:
          "Three updates, one of them a security fix.\n\n- **fastify** 5.2.2 → 5.3.0 (security)\n- **vue** 3.5.12 → 3.5.13\n- **zod** 3.23 → 3.24\n\nTo do: move `fastify` to 5.3.0.",
      },
      {
        status: "ok",
        ms: 38400,
        input: 5980,
        output: 471,
        summary: "Nothing to report: every dependency is up to date.",
      },
      {
        status: "error",
        ms: 30000,
        input: 0,
        output: 0,
        summary: "Two dependencies checked out of nine.",
        error: "interrupted",
      },
      { status: "ok", ms: 41200, input: 6120, output: 512, summary: "Two minor updates, nothing breaks." },
    ],
  });

  /** Stage of a complete installation: a simulated tool host serves the real definitions of its families, the core serves the account's. */
  async function open(options = {}) {
    // The office family is still served from its JSON, next to its code.
    const definitions = (f) => {
      const folder = f === "office" ? "apps/toolhost/src/mcp/office" : "packages/mcp-tools/test/goldens";
      return JSON.parse(fs.readFileSync(path.join(DEPOT, folder, `${f}.golden.json`), "utf8")).outils;
    };
    const host = await demarrerFauxMcp({ nom: "elpis-toolhost", outils: HOST_FAMILIES.flatMap(definitions) });
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "elpis-clips-tools-"));
    const manifest = path.join(folder, "mcp.json");
    fs.writeFileSync(
      manifest,
      JSON.stringify(
        {
          version: 1,
          mcpServers: {
            ...Object.fromEntries(
              CORE_FAMILIES.map((f) => [
                `elpis-${f}`,
                { type: "inprocess", description: `${f} family`, "x-elpis": { role: "app", families: [f] } },
              ]),
            ),
            "elpis-tools": {
              type: "http",
              url: host.url,
              description: "sandbox tools",
              "x-elpis": { role: "toolhost", host: "main", families: ["fs"] },
            },
          },
          placement: { strategy: "single", host: "main" },
        },
        null,
        2,
      ),
    );
    const clean = async () => {
      await host.arreter();
      fs.rmSync(folder, { recursive: true, force: true });
    };
    try {
      const stage = await openStage({
        ...options,
        envSup: { APP_MCP_MANIFEST: manifest, LOCAL_MCP_URL: host.url, ...options.envSup },
      });
      return {
        ...stage,
        close: async () => {
          await stage.close();
          await clean();
        },
      };
    } catch (e) {
      await clean();
      throw e;
    }
  }

  // Past runs of a routine written in the database: one a day at 7, the latest always in the past.
  function storeRuns(core, routineId) {
    withDatabase(core, (db) => {
      const owner = ownerOf(db, routineId);
      const latest = new Date();
      latest.setHours(7, 0, 4, 0);
      if (latest.getTime() > Date.now() - 600_000) latest.setDate(latest.getDate() - 1);
      const add = db.prepare(
        'INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, "trigger", started_at, ended_at, duration_ms, input_tokens, output_tokens, summary, error, files) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      );
      RUNS.forEach((r, i) => {
        const day = new Date(latest);
        day.setDate(day.getDate() - i);
        const at = day.getTime() / 1000;
        const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
        add.run(
          routineId,
          owner,
          r.status,
          "schedule",
          at,
          at + r.ms / 1000,
          r.ms,
          r.input,
          r.output,
          r.summary,
          r.error ?? null,
          JSON.stringify(r.report ? [`${r.report}-${iso}.md`] : []),
        );
      });
    });
  }

  /** Account as the clips expect it, on the home page: work chats, these routines (the run log of the watch written), no notification. Creations are spaced out: two dates equal to the millisecond would leave the order of the lists to chance. */
  async function startOver(stage, keys = []) {
    const { api, core, page } = stage;
    await api.req("POST", "/api/saved/chats/clear-all");
    const chats = [];
    for (const [title, question, answer] of CHATS) {
      chats.push(await storeChat(api, title, [[question, answer]]));
      await wait(15);
    }
    for (const r of (await api.req("GET", "/api/routines")).items)
      await api.req("DELETE", `/api/routines/${r.id}`);
    const routines = {};
    for (const key of keys) {
      routines[key] = (await api.req("POST", "/api/routines", ROUTINES[key])).id;
      await wait(15);
    }
    if (routines.watch) storeRuns(core, routines.watch);
    await api.req("POST", "/api/notifications/clear");
    await backToStart(stage);
    await chat.home(page);
    return { routines, chats };
  }

  return { chat, ROUTINES, CHATS, RUNS, open, startOver };
}
