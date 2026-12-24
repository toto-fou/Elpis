// SPDX-License-Identifier: MIT
/** apps/toolhost/src/composition.ts — composition of the host: configuration, native families, callback client, route families and lifecycle tasks. */
import { setTimeout as attendre } from "node:timers/promises";

import {
  arreterReadinessCache,
  definirFabriqueAgent,
  invalidateSandboxUsage,
  ipConteneurApercu,
  sandboxUsageBytes,
} from "@elpis/sandbox";
import type { IpConteneurApercu } from "@elpis/sandbox";
import { configFile } from "@elpis/config";
import type { Base } from "@elpis/db";
import { AgentClient } from "./files";
import { Agent } from "undici";

import type { Famille } from "./app";
import { BAC_DU_COMPTE, creerFamilleApercuFichiers } from "./apercu-fichiers";
import type { BacDuCompte } from "./apercu-fichiers";
import { creerFamilleBac } from "./sandbox/famille";
import { baseHote } from "./base-hote";
import { installerInvalidationUsage } from "./sandbox/instantanes";
import { createScreenshotFamily } from "./captures";
import { creerFamilleTrames } from "./trames";
import type { ToolhostConfig } from "./config";
import type { CycleDeVie } from "./cycle";
import { arreterFilsCalcul } from "./files/calcul-execution";
import { REGISTRY_SANDBOX } from "./files/common";
import type { FilesSandbox } from "./files/common";
import { arreterPerimesAuDemarrage, boucleBalayage } from "./files/entretien";
import { installMetric } from "./files/write";
import { createFilesFamily } from "./files/family";
import { metriqueHote } from "./files/metrique";
import { boucleRepriseAx } from "./import-ax";
import type { Journal } from "./journal";
import { creerFamilleMandataireApercu } from "./mandataire-apercu";
import { CHEMINS_FACADE, contexteFacade, METHODES, traiterFacade } from "./mcp/facade";
import type { ContexteFacade } from "./mcp/facade";
import { avertirFamillesIgnorees, creerServiceNatif } from "./mcp/natives";
import { creerFamilleJobs } from "./mcp/shell/jobs/routes";
import { agentVeilleDuCompte, installerVeilleurJobs, VeilleurJobs } from "./mcp/shell/jobs/veilleur";
import type { FabriqueNative, ServiceNatif } from "./mcp/natives";
import { FABRIQUES_NATIVES } from "./mcp/registre";
import { closeBrowserRelays, instanceAuthority } from "./mcp/browser/sandbox-service";
import { arreterWorkerOffice } from "./mcp/office/famille";
import { stopOffice } from "./office/preview";
import { CallbackClient } from "./callback";
import { createBaseFamily } from "./base";
import { Terminaux } from "./terminal/pty";
import { baseDuTerminal, installerUsageTerminal, usageBranchee } from "./terminal/quota";
import type { LanceurPty } from "./terminal/pty";
import { creerFamilleTerminal } from "./terminal/routes";
import { SessionsTerminal } from "./terminal/sessions";
import { estErreurAnnulation } from "@elpis/common";

/** `_local_cleanup_loop`: idle PTYs and abandoned sessions are swept every 5 min. */
const TERMINAL_SWEEP_MS = 5 * 60_000;

export interface CompositionOptions {
  readonly journal: Journal;
  readonly cycle?: CycleDeVie;
  readonly connectTimeoutMs?: number;
  readonly startedAt?: number;
  /** Container IP for the preview; default: `ipConteneurApercu` of @elpis/sandbox (tests: a double). */
  readonly previewContainerIp?: IpConteneurApercu;
  /** Work folder and agent of the account's container; default: `BAC_DU_COMPTE` (@elpis/sandbox). */
  readonly accountSandbox?: BacDuCompte;
  /** Database of the terminal sessions (tests); else `baseHote()`, opened at startup. */
  readonly db?: Base;
  readonly ptySpawner?: LanceurPty;
  readonly maxPtyPerAccount?: number;
  /** Brings the container up to date before a terminal opens, and returns the expected hardening (tests); default: that of the account's sandbox. */
  readonly reconcilePty?: (uid: number, username: string) => Promise<boolean>;
  /** Known native families; default: those ported to TS (registry). */
  readonly natives?: Readonly<Record<string, FabriqueNative>>;
  /** Sandbox and agent of the account for the file routes; default: the @elpis/sandbox registry (tests: a sandbox without container). */
  readonly filesSandbox?: FilesSandbox;
}

export interface Composition {
  readonly tc: ToolhostConfig;
  readonly families: Famille[];
  readonly native: ServiceNatif | null;
  readonly callback: CallbackClient;
  readonly terminals: Terminaux;
  readonly sessions: SessionsTerminal;
  /** One pass of the terminal sweep (idle PTYs, abandoned rows). */
  sweepTerminals(): Promise<void>;
  close(): Promise<void>;
}

function facadeFamily(ctx: ContexteFacade): Famille {
  const handle = traiterFacade();
  return {
    nom: "mcp",
    contexte: contexteFacade(ctx),
    routes: CHEMINS_FACADE.map((route) => ({
      methode: METHODES,
      chemin: route,
      processus: ["toolhost"],
      acces: "mcp",
      traiter: handle,
    })),
  };
}

export function compose(tc: ToolhostConfig, o: CompositionOptions): Composition {
  const agent = new Agent({
    connect: { timeout: o.connectTimeoutMs ?? 5_000 },
    headersTimeout: 0,
    bodyTimeout: 0,
    keepAliveTimeout: 4_000,
  });
  const callback = new CallbackClient({ appUrl: tc.app_url, jeton: tc.token, journal: o.journal, agent });
  const watcher = new VeilleurJobs({
    agent: agentVeilleDuCompte,
    relais: callback,
    journal: o.journal,
    ...(o.cycle ? { arret: o.cycle.signalArret } : {}),
  });
  installerVeilleurJobs(watcher);
  const native = creerServiceNatif({
    tc,
    fabriques: o.natives ?? FABRIQUES_NATIVES,
    rappel: callback,
    journal: o.journal,
  });
  avertirFamillesIgnorees(tc, native?.familles.map((f) => f.famille) ?? [], o.journal);
  const facade: ContexteFacade = { natif: native, journal: o.journal };
  definirFabriqueAgent((bac) => new AgentClient(bac));
  const fixed = o.db;
  const db = (): Promise<Base> => (fixed === undefined ? baseDuTerminal() : Promise.resolve(fixed));
  const terminals = new Terminaux({
    journal: o.journal,
    ...(o.ptySpawner ? { lanceur: o.ptySpawner } : {}),
    ...(o.maxPtyPerAccount !== undefined ? { maxParCompte: o.maxPtyPerAccount } : {}),
    ...(o.reconcilePty ? { reconcilier: o.reconcilePty } : {}),
  });
  const sessions = new SessionsTerminal(db);
  const sweepTerminals = async (): Promise<void> => {
    terminals.nettoyerInactifs();
    const purged = await sessions.purger();
    if (purged) o.journal.info(`[PTY] purged ${purged} abandoned session row(s) (>7d).`);
  };
  installerInvalidationUsage(invalidateSandboxUsage);
  installMetric((metric, value, labels) => metriqueHote(o.journal, metric, value, labels));
  installerUsageTerminal((uid, root, quota) => sandboxUsageBytes(uid, root, { quotaBytes: quota }));
  const cycle = o.cycle;
  if (cycle !== undefined) {
    cycle.auDemarrage("arrêt des bacs à relancer", () => arreterPerimesAuDemarrage(o.journal), {
      arrierePlan: true,
    });
    cycle.auDemarrage("balayage des envois abandonnés", () => boucleBalayage(o.journal, cycle.signalArret), {
      arrierePlan: true,
    });
    cycle.auDemarrage(
      "reprise des anciens identifiants AX dans le coffre",
      () => boucleRepriseAx(baseHote, callback, o.journal, cycle.signalArret),
      { arrierePlan: true },
    );
    cycle.alArret("threads de calcul (remplacements, .docx)", arreterFilsCalcul);
    cycle.alArret("conversions Office", stopOffice);
    cycle.alArret("worker Office", arreterWorkerOffice);
    cycle.alArret("abonnement docker events", arreterReadinessCache);
    cycle.auDemarrage("autorité du relais du navigateur des bacs", () => {
      instanceAuthority();
      const { mode, sandbox_users: sandboxUsers } = configFile().browser;
      if ((mode ?? null) !== null || (sandboxUsers ?? null) !== null)
        o.journal.info(
          "[browser] config.json: browser.mode and browser.sandbox_users are ignored, the browser always runs in each account's sandbox",
        );
    });
    cycle.alArret("relais des navigateurs des bacs", closeBrowserRelays);
    cycle.auDemarrage(
      "nettoyage des terminaux",
      () => sweepLoop(sweepTerminals, cycle.signalArret, o.journal),
      { arrierePlan: true },
    );
    cycle.alArret("terminaux", () => terminals.tuerTout());
    cycle.auDemarrage("port de la jauge du terminal", () => {
      if (!usageBranchee())
        o.journal.warn(
          "[PTY] mesure d'occupation du bac non branchée : quota disque du terminal non appliqué",
        );
    });
  }
  return {
    tc,
    native,
    callback,
    families: [
      createBaseFamily({ tc, native, ...(o.startedAt !== undefined ? { startedAt: o.startedAt } : {}) }),
      creerFamilleBac({ journal: o.journal, ...(cycle ? { arret: cycle.signalArret } : {}) }),
      createScreenshotFamily({ journal: o.journal }),
      creerFamilleTrames({ journal: o.journal }),
      creerFamilleApercuFichiers(o.accountSandbox ?? o.filesSandbox ?? BAC_DU_COMPTE),
      creerFamilleMandataireApercu({
        journal: o.journal,
        ipConteneur: o.previewContainerIp ?? ipConteneurApercu,
      }),
      creerFamilleTerminal({
        terminaux: terminals,
        sessions,
        base: db,
        journal: o.journal,
        arret: cycle?.signalArret,
      }),
      createFilesFamily({
        bac: o.filesSandbox ?? REGISTRY_SANDBOX,
        rappel: callback,
        journal: o.journal,
        ...(cycle ? { arret: cycle.signalArret } : {}),
      }),
      creerFamilleJobs({ veilleur: () => watcher }),
      facadeFamily(facade),
    ],
    terminals,
    sessions,
    sweepTerminals,
    async close() {
      watcher.arreter();
      installerVeilleurJobs(null);
      await native?.fermer();
      await arreterWorkerOffice();
      arreterReadinessCache();
      definirFabriqueAgent(null);
      terminals.tuerTout();
      installerInvalidationUsage(null);
      installMetric(null);
      installerUsageTerminal(null);
      await arreterFilsCalcul();
      await agent.destroy();
    },
  };
}

/** Background loop: one sweep every 5 min until shutdown; an error is logged without stopping the loop. */
async function sweepLoop(pass: () => Promise<void>, stop: AbortSignal, journal: Journal): Promise<void> {
  while (!stop.aborted) {
    try {
      await attendre(TERMINAL_SWEEP_MS, undefined, { signal: stop, ref: false });
    } catch (e) {
      if (!stop.aborted && !estErreurAnnulation(e))
        journal.warn(`[CLEANUP] idle terminal sweep stopped: ${e instanceof Error ? e.name : "error"}`);
      return;
    }
    try {
      await pass();
    } catch (e) {
      journal.warn(`[CLEANUP] _cleanup_idle_terminals: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
