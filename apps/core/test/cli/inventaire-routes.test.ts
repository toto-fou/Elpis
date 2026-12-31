// SPDX-License-Identifier: MIT
/** apps/core/test/cli/inventaire-routes.test.ts — les 459 routes du Python classées sur les apps composées (main, admin, hôte d'outils) : portée (montée dans chacun de ses process, garde cohérente), relayée vers l'hôte d'outils, ou retirée avec sa raison ; `etat` de routes-inventory.json tenu à jour (ELPIS_INVENTAIRE_ECRIRE=1 le réécrit). */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { creerIdentite, IDENTITY_HEADER, forgetAuditConfiguration, sign } from "@elpis/security";
import FindMyWay from "find-my-way";
import type { HTTPMethod } from "find-my-way";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { compose as composerHote, creerAppToolhost } from "@elpis/toolhost";
import { defaultConfig } from "@elpis/toolhost/test";
import { composeCore } from "../../src/composition";
import { installerCrochetJournal } from "../../src/journal";
import { installerRelaisModeles } from "../../src/llm/cache-modeles";
import { installerDiffusion } from "../../src/llm/ports";
import { isPreviewPath, isRelayedPath } from "../../src/relay/chemins";
import type { Acces } from "../../src/routes";
import { appTest, journalMuet } from "../aides";
import { dependancesAuth } from "./aides";

const FICHIER = new URL("../vecteurs/routes-inventory.json", import.meta.url);

interface RouteInventaire {
  methodes: string[];
  chemin: string;
  process: string[];
  publique: boolean | null;
  gardes: string[];
  type: string;
  etat: string;
}

interface Montee {
  famille: string;
  acces: Acces;
  chemin: string;
}

/** Routes de Remote code et de la distribution d'opencode, retirées avec eux. */
const REMOTE_CODE: readonly string[] = [
  "GET /api/cli/bundle/{os_key}",
  "GET /api/cli/install.ps1",
  "GET /api/cli/install.sh",
  "GET /api/cli/opencode.json",
  "GET /api/cli/opencode/families",
  "GET /api/code/agents",
  "POST /api/code/bye",
  "GET /api/code/clients",
  "POST /api/code/clients/{cid}/disconnect",
  "POST /api/code/clients/{cid}/exit",
  "GET /api/code/commands",
  "GET /api/code/config",
  "GET /api/code/health",
  "GET /api/code/hello",
  "POST /api/code/ingest",
  "GET /api/code/models",
  "POST /api/code/new",
  "POST /api/code/pair/confirm",
  "GET /api/code/pair/poll",
  "POST /api/code/pair/start",
  "GET /api/code/plugin.js",
  "GET /api/code/plugin.ts",
  "GET /api/code/pull",
  "GET /api/code/sessions",
  "DELETE /api/code/sessions/{sid}",
  "POST /api/code/sessions/{sid}/abort",
  "POST /api/code/sessions/{sid}/action",
  "POST /api/code/sessions/{sid}/command",
  "GET /api/code/sessions/{sid}/messages",
  "GET /api/code/sessions/{sid}/permissions",
  "POST /api/code/sessions/{sid}/permissions/{pid}",
  "POST /api/code/sessions/{sid}/prompt",
  "GET /api/code/sessions/{sid}/questions",
  "POST /api/code/sessions/{sid}/questions/{qid}",
  "POST /api/code/sessions/{sid}/rename",
  "GET /api/code/stream",
  "POST /api/code/token",
  "POST /api/code/token/rotate",
  "GET /opencode",
  "GET /opencode.ps1",
];

/** Routes of the RAG, retired after the inventory was recorded: their recorded state stays "ts". */
const RAG_ROUTES: readonly string[] = ["POST /api/admin/rag-service/test", "GET /api/rag/collections"];

/** Routes of the daily report, retired after the inventory was recorded: their recorded state stays "ts". */
const DAILY_REPORT_ROUTES: readonly string[] = [
  "GET /api/admin/report/daily",
  "GET /api/admin/report/daily/auto",
  "POST /api/admin/report/daily/auto",
  "POST /api/admin/report/daily/generate",
  "GET /api/admin/report/daily/list",
];

/** Routes of Elpis's LLM queue (scheduling mode, queue state), retired after the inventory was recorded: their recorded state stays "ts". */
const LLM_QUEUE_ROUTES: readonly string[] = [
  "POST /api/admin/llm-scheduling-mode",
  "GET /api/llm/queue-status",
  "GET /api/llm/queue-status/stream",
];
/** Routes of the engine capabilities and their probe, retired once nothing read them: their recorded state stays "ts". */
const CAPABILITY_ROUTES: readonly string[] = [
  "GET /api/admin/llm-capabilities",
  "POST /api/admin/llm-capabilities/probe",
];
/** The console's blocking backup download, replaced by a followed job (`/api/admin/backup/job`): its recorded state stays "ts". */
const BACKUP_DOWNLOAD_ROUTES: readonly string[] = ["GET /api/admin/backup"];
/** The sandbox's multi-file zip, replaced by a download job that keeps folders whole (`/api/sandbox/download/job`). */
const MULTI_DOWNLOAD_ROUTES: readonly string[] = ["POST /api/sandbox/download-multi"];
/** Routes of the desktop Studio (capture, inspector, automations, vision for scripts), retired after the inventory was recorded: their recorded state stays "ts". */
const DESKTOP_STUDIO_ROUTES: readonly string[] = [
  "POST /api/desktop/act",
  "POST /api/desktop/automation-bundle",
  "POST /api/desktop/capture",
  "POST /api/desktop/launch",
  "POST /api/desktop/locate",
  "GET /api/desktop/monitors",
  "POST /api/desktop/read",
  "POST /api/desktop/run-automation",
  "POST /api/desktop/run-automation-matrix",
  "GET /api/desktop/run-automation/status",
  "POST /api/desktop/run-automation/stop",
  "GET /api/desktop/run-file",
  "POST /api/desktop/select-monitor",
  "POST /api/desktop/wait-window",
];
/** Aborting a merge, replaced by `/api/sandbox/git/abort` for any stopped Git operation: its recorded state stays "ts". */
const MERGE_ABORT_ROUTES: readonly string[] = ["POST /api/sandbox/git/merge-abort"];
/** Reading a repository address, now done in the page by the reader it shares with the server: its recorded state stays "ts". */
const ADDRESS_ROUTES: readonly string[] = ["POST /api/git/connectors/parse"];
/** Author written in a repository, which no page asks for: its recorded state stays "ts". */
const GIT_CONFIG_ROUTES: readonly string[] = ["POST /api/sandbox/git/config"];
/** Servers of the sandbox, now shown by `/webview` with an id in the address: their recorded state stays "ts". */
const SERVER_PREVIEW_ROUTES: readonly string[] = [
  "GET,HEAD,POST /api/sandbox/preview/{port}/{path:path}",
  "GET,HEAD,OPTIONS,POST /api/sandbox/pvs/{token}/{port}/{path:path}",
];
/** Routes no page, tool or script called, retired after the inventory was recorded: their recorded state stays "ts". */
const UNUSED_ROUTES: readonly string[] = [
  "GET /api/config",
  "PUT /api/config",
  "GET /api/auth/check",
  "GET /api/admin/terminal/stats",
  "POST /api/chat/compress",
  "GET /api/runs/{run_id}",
  "GET /api/llm/health",
  "GET /api/ax/sites/{site}/stats",
  "GET /api/ax/sites/{site}/tree",
  "GET /api/memory/audit",
  "GET /api/admin/observability/audit-recent",
  "POST /api/tools/extract-text",
  "PUT /api/saved/chats/{chat_id}/save-messages",
  "GET /api/admin/system-prompts/_preview",
];
const RETIRED_AFTER_RECORDING: readonly string[] = [
  ...SERVER_PREVIEW_ROUTES,
  ...RAG_ROUTES,
  ...DAILY_REPORT_ROUTES,
  ...LLM_QUEUE_ROUTES,
  ...CAPABILITY_ROUTES,
  ...BACKUP_DOWNLOAD_ROUTES,
  ...MULTI_DOWNLOAD_ROUTES,
  ...DESKTOP_STUDIO_ROUTES,
  ...MERGE_ABORT_ROUTES,
  ...ADDRESS_ROUTES,
  ...GIT_CONFIG_ROUTES,
  ...UNUSED_ROUTES,
];

/** Routes du Python non portées, avec leur raison (une ligne par route). */
const RETIREES: Readonly<Record<string, string>> = {
  "POST /api/mcp/upload":
    "plus de code MCP déposé sur le serveur : un serveur MCP se branche par son adresse (HTTP ou SSE)",
  "GET /api/mcp/custom-servers":
    "liste de dossiers de serveurs MCP à lancer : plus aucune commande n'est lancée depuis la configuration",
  "DELETE /api/mcp/custom-servers/{name}": "the folder of uploaded MCP servers is removed",
  "GET /api/cli/ca.crt": "CA locale servie par GET /api/desktop/ca.crt",
  "POST /api/admin/security/sessions/clear-user-revocation/{user_id}":
    "sans effet ni appelant : lever une coupure ne ressuscite jamais d'anciennes sessions",
  ...Object.fromEntries(RAG_ROUTES.map((k) => [k, "the RAG is removed"])),
  ...Object.fromEntries(DAILY_REPORT_ROUTES.map((k) => [k, "the daily report is removed"])),
  ...Object.fromEntries(LLM_QUEUE_ROUTES.map((k) => [k, "Elpis's LLM queue is removed"])),
  ...Object.fromEntries(CAPABILITY_ROUTES.map((k) => [k, "the engine capability routes are removed"])),
  ...Object.fromEntries(
    BACKUP_DOWNLOAD_ROUTES.map((k) => [
      k,
      "the console's backup runs as a followed job, its archive downloaded once built",
    ]),
  ),
  ...Object.fromEntries(
    MULTI_DOWNLOAD_ROUTES.map((k) => [k, "a selection downloads as one job, its folders kept whole"]),
  ),
  ...Object.fromEntries(DESKTOP_STUDIO_ROUTES.map((k) => [k, "the desktop Studio is removed"])),
  ...Object.fromEntries(MERGE_ABORT_ROUTES.map((k) => [k, "any stopped Git operation is aborted by /abort"])),
  ...Object.fromEntries(ADDRESS_ROUTES.map((k) => [k, "the page reads the address itself"])),
  ...Object.fromEntries(GIT_CONFIG_ROUTES.map((k) => [k, "the panel commits under the name of the account"])),
  ...Object.fromEntries(SERVER_PREVIEW_ROUTES.map((k) => [k, "a server is shown by /webview"])),
  ...Object.fromEntries(UNUSED_ROUTES.map((k) => [k, "nothing called it"])),
  ...Object.fromEntries(REMOTE_CODE.map((k) => [k, "Remote code et distribution d'opencode retirés"])),
};

/** Routes de l'hôte d'outils seul et l'accès attendu sur l'hôte TS (porte avant le routage : invisible à l'analyse statique du Python). */
const HOTE_SEUL: Readonly<Record<string, string>> = {
  "GET /health": "public",
  "GET /manifest": "enveloppe",
  "POST /internal/file-history/session": "enveloppe",
};

/** Tool host routes of the TS alone under a prefix main relays (`/api/sandbox/*`): expected access and gap. */
const ADDED_RELAYED: Readonly<Record<string, { acces: string; ecart: string }>> = Object.fromEntries(
  [
    ["downloads in place", "POST /api/sandbox/download/job", "GET /api/sandbox/download/job/{id}"],
    ["tree read by folder", "POST /api/sandbox/tree"],
    ["running servers, for the web preview", "GET /api/sandbox/web-servers"],
    ["project folder", "GET /api/sandbox/git/folder"],
    ["pages of a document as one picture", "GET /api/sandbox/office/look"],
    ["stopped Git operation", "POST /api/sandbox/git/abort", "POST /api/sandbox/git/continue"],
  ].flatMap(([ecart = "", ...routes]) => routes.map((k) => [k, { acces: "enveloppe", ecart }])),
);

/** Routes de l'hôte d'outils propres au TS (absentes du Python) : accès attendu et écart ; jamais sous un préfixe relayé par main. */
const AJOUTEES_HOTE: Readonly<Record<string, { acces: string; ecart: string }>> = {
  "POST /api/internal/sandbox/set-aside": { acces: "enveloppe", ecart: "bac gardé à la suppression" },
  "POST /api/internal/sandbox/restore": { acces: "enveloppe", ecart: "bac gardé à la suppression" },
  "POST /api/internal/sandbox/discard": { acces: "enveloppe", ecart: "bac gardé à la suppression" },
  "POST /api/internal/sandbox/purge-work": { acces: "enveloppe", ecart: "bac par l'hôte" },
  "POST /api/internal/sandbox/network": { acces: "enveloppe", ecart: "réseau du bac par l'hôte" },
  "POST /api/internal/sandbox/erase-attachments": { acces: "enveloppe", ecart: "files of a deleted chat" },
  "POST /api/internal/account/purge": { acces: "enveloppe", ecart: "purge du compte" },
  "GET /api/internal/sandboxes/health": { acces: "enveloppe", ecart: "console Docker" },
  "GET /api/internal/sandboxes/running": { acces: "enveloppe", ecart: "console Docker" },
  "GET /api/internal/sandboxes/containers": { acces: "enveloppe", ecart: "console Docker" },
  "POST /api/internal/sandboxes/stop": { acces: "enveloppe", ecart: "console Docker" },
  "POST /api/internal/sandboxes/destroy": { acces: "enveloppe", ecart: "console Docker" },
  "POST /api/internal/sandboxes/gc": { acces: "enveloppe", ecart: "console Docker" },
  "POST /api/internal/jobs/watch": { acces: "enveloppe", ecart: "shell_job" },
  "POST /api/internal/browser/cleanup-children": {
    acces: "enveloppe",
    ecart: "navigateur des bacs pour main",
  },
  "POST /api/internal/browser/session-url": { acces: "enveloppe", ecart: "navigateur des bacs pour main" },
  "POST /api/internal/jobs/kill": { acces: "enveloppe", ecart: "shell_job" },
  "POST /api/internal/sandbox/backup-work": {
    acces: "enveloppe",
    ecart: "/work lu par l'hôte pour la sauvegarde",
  },
  "POST /api/internal/sandbox/work-file": {
    acces: "enveloppe",
    ecart: "/work écrit par l'hôte pour la restauration",
  },
};

/** Routes servies par un motif joker (le traitement aiguille sur la fin du chemin) ; tout autre joker serait un faux « porté ». */
const JOKERS: Readonly<Record<string, string>> = {
  "GET /api/llm/models/{model_id:path}/effective-params": "/api/llm/models/*",
  "GET /api/llm/models/{model_id:path}/props": "/api/llm/models/*",
};

/** Garde vérifiée par le traitement, que l'analyse statique du Python lit comme une session exigée. */
const GARDE_DANS_LE_TRAITEMENT: Readonly<Record<string, Acces>> = {
  "GET /api/admin/metrics/prometheus": "public",
};

/** Gardes admises côté TS selon la classe de garde de l'inventaire (session exigée, aucune session, à relire). */
const GARDES: Readonly<Record<string, readonly Acces[]>> = {
  session: ["session", "staff", "admin"],
  aucune: ["public", "loopback", "service", "interne"],
  relire: ["public", "session", "staff", "admin"],
};

const cle = (r: RouteInventaire): string => `${r.methodes.join(",")} ${r.chemin}`;

/** Méthode du routeur : une route WebSocket est un GET qui porte un gestionnaire ws. */
const methodeRouteur = (m: string): HTTPMethod => (m === "WS" ? "GET" : m) as HTTPMethod;

/** URL concrète d'un chemin Starlette : `{x}` → `x1`, `{x:int}` → `1`, `{x:path}` → `a/b`. */
function urlConcrete(chemin: string): string {
  return chemin.replace(/\{([a-z_]+)(?::([a-z]+))?\}/gu, (_m, nom: string, type?: string) =>
    type === "int" ? "1" : type === "path" ? "a/b" : `${nom}1`,
  );
}

function classeDeGarde(r: RouteInventaire): keyof typeof GARDES {
  return r.publique === false ? "session" : r.publique === true ? "aucune" : "relire";
}

/** Gardes admises : une route d'administration qui exige une session exige aussi le rôle (staff ou admin). */
function gardesAdmises(r: RouteInventaire, k: string): readonly Acces[] {
  if (k in GARDE_DANS_LE_TRAITEMENT) return [GARDE_DANS_LE_TRAITEMENT[k]!];
  const classe = classeDeGarde(r);
  return classe === "session" && r.chemin.startsWith("/api/admin/") ? ["staff", "admin"] : GARDES[classe]!;
}

describe("inventaire des routes du Python sur l'app composée", () => {
  let dossier: string;
  let restaurer: () => void;
  const auditAvant = process.env["ELPIS_AUDIT_DIR"];

  beforeAll(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-inventaire-routes-"));
    writeFileSync(join(dossier, "config.json"), "{}");
    process.env["ELPIS_AUDIT_DIR"] = join(dossier, "audit");
    restaurer = overrideConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
    invalidateConfigCache();
  });

  afterAll(() => {
    restaurer();
    if (auditAvant === undefined) delete process.env["ELPIS_AUDIT_DIR"];
    else process.env["ELPIS_AUDIT_DIR"] = auditAvant;
    forgetAuditConfiguration();
    installerCrochetJournal(null);
    installerDiffusion(null);
    installerRelaisModeles(null);
    rmSync(dossier, { recursive: true, force: true });
  });

  it("chaque route portée dans ses process sous une garde cohérente, relayée, ou retirée avec sa raison", async () => {
    const inventaire = JSON.parse(readFileSync(FICHIER, "utf-8")) as {
      routes: RouteInventaire[];
      totaux: Record<string, unknown>;
    };
    const routeurs = new Map<string, FindMyWay.Instance<FindMyWay.HTTPVersion.V1>>();
    const montesHote: string[] = [];
    const t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    try {
      for (const mode of ["main", "admin"] as const) {
        const c = await composeCore(mode, t.base, journalMuet, dependancesAuth(t.base));
        const app = await appTest({ ...c, mode });
        const routeur = FindMyWay();
        const declarees = new Map<string, Montee>();
        for (const r of app.elpis.routes)
          for (const m of r.methodes)
            declarees.set(`${m} ${r.chemin}`, { famille: r.famille, acces: r.acces, chemin: r.chemin });
        for (const [k, montee] of declarees) {
          const [m, chemin] = [k.slice(0, k.indexOf(" ")), k.slice(k.indexOf(" ") + 1)];
          routeur.on(m as HTTPMethod, chemin, () => undefined, montee);
          if (m === "GET" && !declarees.has(`HEAD ${chemin}`))
            routeur.on("HEAD", chemin, () => undefined, montee);
        }
        routeurs.set(mode, routeur);
        await app.close();
        c.events.systemEvents.fermer({ type: "fin" });
      }
      const hote = composerHote({ ...defaultConfig(), token: "inventaire" }, { journal: journalMuet });
      const appHote = await creerAppToolhost({ tc: hote.tc, familles: hote.families, journal: journalMuet });
      const routeurHote = FindMyWay();
      for (const r of appHote.elpis.routes) {
        if (r.famille === "mcp") continue;
        for (const m of r.methodes) {
          routeurHote.on(m as HTTPMethod, r.chemin, () => undefined, r);
          const methode = m === "GET" && r.chemin.startsWith("/ws/") ? "WS" : m;
          montesHote.push(`${methode} ${r.chemin.replace(/:([A-Za-z_][A-Za-z0-9_]*)/gu, "{$1}")}`);
        }
      }
      routeurs.set("toolhost", routeurHote);
      await appHote.close();
      await hote.close();
    } finally {
      await t.fermer();
    }

    const servies = new Set(
      inventaire.routes.flatMap((r) =>
        r.process.flatMap((p) => r.methodes.map((m) => `${p} ${m} ${r.chemin}`)),
      ),
    );
    const etats = new Map<RouteInventaire, string>();
    const ecarts: string[] = [];
    const canonique = (k: string): string => k.replace(/\{[^}:]+:path\}/gu, "*").replace(/\{[^}]+\}/gu, "{}");
    const duHote = new Set(
      inventaire.routes
        .filter((r) => r.process.includes("toolhost"))
        .flatMap((r) => r.methodes.map((m) => canonique(`${m} ${r.chemin}`))),
    );
    for (const k of montesHote) {
      const ajout = AJOUTEES_HOTE[k] ?? ADDED_RELAYED[k];
      if (ajout !== undefined) {
        const [m = "", chemin = ""] = k.split(" ");
        const montee = routeurs.get("toolhost")!.find(m as HTTPMethod, chemin)?.store as
          { acces?: string } | undefined;
        if (montee?.acces !== ajout.acces || isRelayedPath(chemin) !== k in ADDED_RELAYED)
          ecarts.push(
            `toolhost ${k} : ajout ${ajout.ecart} en ${String(montee?.acces)}, relayé : ${isRelayedPath(chemin)}`,
          );
      } else if (!duHote.has(canonique(k))) ecarts.push(`toolhost ${k} : montée sans être servie`);
    }
    for (const r of inventaire.routes) {
      const k = cle(r);
      if (r.process.length === 1 && r.process[0] === "toolhost") {
        const attendu = HOTE_SEUL[k];
        if (attendu === undefined) ecarts.push(`${k} : route de l'hôte d'outils seul non répertoriée`);
        const montees = r.methodes.map(
          (m) =>
            (routeurs.get("toolhost")!.find(methodeRouteur(m), urlConcrete(r.chemin))?.store ??
              null) as Montee | null,
        );
        for (const montee of montees)
          if (montee !== null && montee.acces !== attendu)
            ecarts.push(`toolhost ${k} : garde ${montee.acces}, attendue ${attendu}`);
        etats.set(r, montees.every((x) => x !== null) ? "ts" : "python");
        continue;
      }
      const vus = new Set<string>();
      for (const mode of ["main", "admin"] as const) {
        const servie = r.process.includes(mode);
        for (const m of r.methodes) {
          const trouvee = routeurs.get(mode)!.find(methodeRouteur(m), urlConcrete(r.chemin));
          const montee = (trouvee?.store ?? null) as Montee | null;
          if (!servie) {
            if (montee !== null && montee.famille !== "relais" && !servies.has(`${mode} ${m} ${r.chemin}`))
              ecarts.push(`${k} : montée dans ${mode} sans y être servie`);
            continue;
          }
          // The address of a retired route, read as the parameter of another one, is not that route.
          const asParameter = RETIREES[k] !== undefined && montee?.chemin.includes(":") && !k.includes("{");
          if (montee === null || asParameter) {
            vus.add("absente");
            continue;
          }
          if (montee.famille === "relais") {
            const url = urlConcrete(r.chemin);
            const prefixe = isRelayedPath(url) || isPreviewPath(url);
            const surHote = routeurs.get("toolhost")!.find(methodeRouteur(m), url) !== null;
            vus.add(
              mode === "main" && r.process.includes("toolhost") && prefixe
                ? surHote
                  ? "ts"
                  : "relayé"
                : "relais inattendu",
            );
            if (RETIREES[k] === undefined && !gardesAdmises(r, k).includes(montee.acces))
              ecarts.push(
                `${mode} ${m} ${r.chemin} : relayée sous la garde ${montee.acces} pour une route « ${classeDeGarde(r)} »`,
              );
            continue;
          }
          vus.add("ts");
          if (montee.chemin.includes("*") && JOKERS[k] !== montee.chemin)
            ecarts.push(
              `${mode} ${m} ${r.chemin} : servie par le joker ${montee.chemin} (${montee.famille})`,
            );
          if (!gardesAdmises(r, k).includes(montee.acces))
            ecarts.push(
              `${mode} ${m} ${r.chemin} : garde ${montee.acces} pour une route « ${classeDeGarde(r)} »`,
            );
        }
      }
      const raison = RETIREES[k];
      if (raison !== undefined) {
        if (vus.has("ts")) ecarts.push(`${k} : déclarée retirée mais montée`);
        etats.set(r, "retiré");
      } else if (vus.size === 1 && (vus.has("ts") || vus.has("relayé"))) etats.set(r, [...vus][0]!);
      else ecarts.push(`${k} : ${[...vus].join(" + ")}`);
    }
    expect(ecarts).toEqual([]);

    const differences = inventaire.routes.filter(
      (r) =>
        etats.get(r) !== (RETIRED_AFTER_RECORDING.includes(cle(r)) && r.etat === "ts" ? "retiré" : r.etat),
    );
    if (process.env["ELPIS_INVENTAIRE_ECRIRE"] === "1" && differences.length) {
      for (const r of inventaire.routes) r.etat = etats.get(r)!;
      const parEtat: Record<string, number> = {};
      for (const e of [...etats.values()].sort()) parEtat[e] = (parEtat[e] ?? 0) + 1;
      inventaire.totaux["par_etat"] = parEtat;
      writeFileSync(FICHIER, JSON.stringify(inventaire, null, 2) + "\n", "utf-8");
      return;
    }
    expect(
      differences.map((r) => `${cle(r)} (${r.process.join(",")}) : ${r.etat} → ${etats.get(r)}`),
      "état à reporter : ELPIS_INVENTAIRE_ECRIRE=1 npx vitest run apps/core/test/cli/inventaire-routes.test.ts",
    ).toEqual([]);
  });

  it("OpenAPI automatique de FastAPI non reproduit (v9 §3, 8 quater) : /docs, /redoc et /openapi.json en 404 sur main, admin et l'hôte d'outils", async () => {
    const chemins = ["/docs", "/docs/", "/docs/oauth2-redirect", "/redoc", "/openapi.json"];
    const vus: string[] = [];
    const t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    try {
      for (const mode of ["main", "admin"] as const) {
        const c = await composeCore(mode, t.base, journalMuet, dependancesAuth(t.base));
        const app = await appTest({ ...c, mode });
        try {
          for (const chemin of chemins)
            for (const method of ["GET", "HEAD"] as const) {
              const rep = await app.inject({ method, url: chemin });
              vus.push(`${mode} ${method} ${chemin} ${rep.statusCode} ${rep.body}`);
            }
        } finally {
          await app.close();
          c.events.systemEvents.fermer({ type: "fin" });
        }
      }
    } finally {
      await t.fermer();
    }
    const hote = composerHote({ ...defaultConfig(), token: "inventaire" }, { journal: journalMuet });
    const appHote = await creerAppToolhost({ tc: hote.tc, familles: hote.families, journal: journalMuet });
    try {
      for (const chemin of chemins) {
        const rep = await appHote.inject({
          method: "GET",
          url: chemin,
          headers: {
            authorization: "Bearer inventaire",
            [IDENTITY_HEADER]: sign(creerIdentite({ user_id: 1, username: "alice" }), "inventaire"),
          },
        });
        vus.push(`toolhost GET ${chemin} ${rep.statusCode} ${rep.body}`);
      }
    } finally {
      await appHote.close();
      await hote.close();
    }
    const corps = (method: string) => (method === "HEAD" ? "" : '{"detail":"Not Found"}');
    expect(vus).toEqual([
      ...(["main", "admin"] as const).flatMap((mode) =>
        chemins.flatMap((c) => (["GET", "HEAD"] as const).map((m) => `${mode} ${m} ${c} 404 ${corps(m)}`)),
      ),
      // Hôte d'outils : 404 en texte du montage `/` du service MCP (porte.ts).
      ...chemins.map((c) => `toolhost GET ${c} 404 Not Found`),
    ]);
  });
});
