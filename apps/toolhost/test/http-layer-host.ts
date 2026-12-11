// SPDX-License-Identifier: MIT
/** apps/toolhost/test/http-layer-host.ts — the tool host's routes that read a body or parameters, on fakes (an agent that refuses every call, a fake terminal and jobs, no preview container): what a request gets before any container, process or network. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { IpConteneurApercu } from "@elpis/sandbox";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import type { FastifyInstance } from "fastify";

import { creerAppToolhost } from "../src/app";
import { creerFamilleCaptures } from "../src/captures";
import { AgentError } from "../src/files";
import { RAPPEL_ABSENT } from "../src/files/commun";
import type { ContexteFichiers } from "../src/files/commun";
import { routesDownloadJobs } from "../src/files/download-jobs";
import { routesEcriture } from "../src/files/ecriture";
import { routesLecture } from "../src/files/lecture";
import { routesOutils } from "../src/files/outils";
import { routesRecherche } from "../src/files/recherche";
import { creerFamilleMandataireApercu } from "../src/mandataire-apercu";
import { creerFamilleJobs } from "../src/mcp/shell/jobs/routes";
import type { AgentJobs } from "../src/mcp/shell/jobs/outil";
import type { VeilleurJobs } from "../src/mcp/shell/jobs/veilleur";
import { routesOffice } from "../src/office/routes";
import { routesConsole } from "../src/sandbox/console";
import { routesInstantanes } from "../src/sandbox/instantanes";
import { routesInternes } from "../src/sandbox/interne";
import { routesMe } from "../src/sandbox/routes-me";
import { creerFamilleSocle } from "../src/socle";
import type { Terminaux } from "../src/terminal/pty";
import type { SessionsTerminal } from "../src/terminal/sessions";
import { creerFamilleTerminal } from "../src/terminal/routes";
import { creerFamilleTrames } from "../src/trames";
import { configTest, entetes, journalMuet } from "./aides";

/** Status and `detail` of a reply (`"ok"` for a success, the first 60 characters of a reply that is not JSON). */
type Outcome = readonly [number, unknown];

/** What the fakes received, in order. */
type Seen = unknown[][];

export interface LayerHost {
  readonly seen: Seen;
  send(method: string, url: string, payload?: string | Buffer, contentType?: string): Promise<Outcome>;
  close(): Promise<void>;
}

/** The agent's refusal every file route meets once its checks pass. */
const AGENT_DOWN = new AgentError("container_down", "fake agent");

function fakeTerminal(seen: Seen): { terminaux: Terminaux; sessions: SessionsTerminal } {
  const term = {
    racine: "/nonexistent",
    ecrire: (data: Buffer) => void seen.push(["write", data.toString("utf-8")]),
    redimensionner: (rows: number, cols: number) => void seen.push(["resize", rows, cols]),
  };
  const terminaux = {
    obtenir: async (uid: number) => {
      seen.push(["obtain", uid]);
      return term;
    },
    tuerSession: (uid: number, sid: string) => void seen.push(["kill", uid, sid]),
  };
  const sessions = {
    lister: async () => [],
    inserer: async (uid: number, tid: number | null, name: string) => {
      seen.push(["insert", uid, tid, name]);
      return { id: "s1", uid, tid, name, created_at: 1, last_connected_at: 1 };
    },
    renommer: async (sid: string, uid: number, name: string) => {
      seen.push(["rename", sid, uid, name]);
      return true;
    },
    supprimer: async () => true,
  };
  return {
    terminaux: terminaux as unknown as Terminaux,
    sessions: sessions as unknown as SessionsTerminal,
  };
}

function fakeJobs(seen: Seen): { veilleur: () => VeilleurJobs; agent: () => Promise<AgentJobs> } {
  const veilleur = {
    veiller: (_c: unknown, ids: readonly string[], since: number | null = null) => {
      seen.push(["watch", [...ids], since]);
      return true;
    },
    declarerPerdus: async () => true,
  };
  const agent = {
    jobsKill: async (o: { id: string; by: string; purge: boolean }) => {
      seen.push(["kill", o.id, o.by, o.purge]);
      return { killed_pids: [], state: "killed" };
    },
  };
  return {
    veilleur: () => veilleur as unknown as VeilleurJobs,
    agent: () => Promise.resolve(agent as unknown as AgentJobs),
  };
}

/** The host over a temporary sandbox folder and config (removed by `close`). */
export async function layerHost(): Promise<LayerHost> {
  const tmp = mkdtempSync(path.join(tmpdir(), "elpis-th-layer-"));
  const work = path.join(tmp, "sb", "hugo", "work");
  mkdirSync(work, { recursive: true });
  writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ app: {} }));
  const env = { APP_FILE_HISTORY_DIR: process.env["APP_FILE_HISTORY_DIR"] };
  process.env["APP_FILE_HISTORY_DIR"] = path.join(tmp, "fh");
  const restore = surchargerConfig({
    SANDBOX_DIR: path.join(tmp, "sb"),
    CONFIG_JSON_PATH: path.join(tmp, "config.json"),
  });
  invalidateConfigCache();
  const seen: Seen = [];
  const ctx: ContexteFichiers = {
    bac: { racine: () => Promise.resolve(work), agent: () => Promise.reject(AGENT_DOWN) },
    rappel: RAPPEL_ABSENT,
    journal: journalMuet,
  };
  const preview: IpConteneurApercu = { ip: () => Promise.resolve(null), oublier: () => undefined };
  const app: FastifyInstance = await creerAppToolhost({
    tc: configTest(),
    journal: journalMuet,
    familles: [
      {
        nom: "fichiers",
        routes: [
          ...routesLecture(ctx),
          ...routesDownloadJobs(ctx),
          ...routesEcriture(ctx),
          ...routesRecherche(ctx),
          ...routesOutils(),
          ...routesOffice(ctx),
        ],
      },
      creerFamilleTerminal({
        ...fakeTerminal(seen),
        base: () => Promise.reject(new Error("no base")),
        journal: journalMuet,
      }),
      { nom: "me", routes: routesMe(journalMuet) },
      creerFamilleJobs(fakeJobs(seen)),
      { nom: "interne", routes: routesInternes() },
      { nom: "console", routes: routesConsole() },
      { nom: "instantanes", routes: routesInstantanes() },
      creerFamilleSocle({ tc: configTest(), stdio: () => ({ command: "x", args: [] }) }),
      creerFamilleTrames({ journal: journalMuet, strict: () => true }),
      creerFamilleCaptures({ journal: journalMuet }),
      creerFamilleMandataireApercu({ journal: journalMuet, ipConteneur: preview }),
    ],
  });
  return {
    seen,
    async send(method, url, payload, contentType = "application/json") {
      const r = await app.inject({
        method: method as "GET",
        url,
        headers: { ...entetes(), ...(payload === undefined ? {} : { "content-type": contentType }) },
        ...(payload === undefined ? {} : { payload }),
      });
      if (r.statusCode < 300) return [r.statusCode, "ok"];
      const type = String(r.headers["content-type"] ?? "");
      if (!type.includes("json")) return [r.statusCode, r.body.slice(0, 60)];
      const body: unknown = r.json();
      return [
        r.statusCode,
        body !== null && typeof body === "object" && "detail" in body ? body.detail : body,
      ];
    },
    async close() {
      await app.close();
      restore();
      if (env.APP_FILE_HISTORY_DIR === undefined) delete process.env["APP_FILE_HISTORY_DIR"];
      else process.env["APP_FILE_HISTORY_DIR"] = env.APP_FILE_HISTORY_DIR;
      invalidateConfigCache();
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}
