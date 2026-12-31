// SPDX-License-Identifier: MIT
/** apps/toolhost/src/composition.ts — composition of the host: configuration, native families, callback client, route families and lifecycle tasks. */
import { setTimeout as attendre } from "node:timers/promises";

import {
  arreterReadinessCache,
  closeNetwork,
  definirFabriqueAgent,
  invalidateSandboxUsage,
  networkSettings,
  sandboxUsageBytes,
  setProfileSource,
} from "@elpis/sandbox";
import { configFile } from "@elpis/config";
import type { Base } from "@elpis/db";
import { AgentClient } from "./files";
import { Agent } from "undici";

import type { Famille } from "./app";
import { routesOf } from "./routes";
import { BAC_DU_COMPTE, creerFamilleApercuFichiers } from "./apercu-fichiers";
import type { BacDuCompte } from "./apercu-fichiers";
import { creerFamilleBac } from "./sandbox/famille";
import { reviewNetworks } from "./sandbox/internal";
import { resumeSandboxes } from "./sandbox/resume";
import { baseHote } from "./base-hote";
import { installerInvalidationUsage } from "./sandbox/instantanes";
import { createScreenshotFamily } from "./captures";
import { creerFamilleTrames } from "./trames";
import type { ToolhostConfig } from "./config";
import type { CycleDeVie } from "./cycle";
import { arreterFilsCalcul } from "./files/calcul-execution";
import { REGISTRY_SANDBOX } from "./files/common";
import type { FilesSandbox } from "./files/common";
import { boucleBalayage } from "./files/entretien";
import { installMetric } from "./files/write";
import { createFilesFamily } from "./files/family";
import { metriqueHote } from "./files/metrique";
import { boucleRepriseAx } from "./import-ax";
import type { Journal } from "./journal";
import { createWebServersFamily } from "./preview-tunnel";
import { CHEMINS_FACADE, contexteFacade, METHODES, traiterFacade } from "./mcp/facade";
import type { ContexteFacade } from "./mcp/facade";
import { avertirFamillesIgnorees, creerServiceNatif } from "./mcp/natives";
import { creerFamilleJobs } from "./mcp/shell/jobs/routes";
import { agentVeilleDuCompte, installerVeilleurJobs, VeilleurJobs } from "./mcp/shell/jobs/veilleur";
import type { FabriqueNative, ServiceNatif } from "./mcp/natives";
import { NATIVE_FACTORIES } from "./mcp/registry";
import { closeBrowserRelays, instanceAuthority } from "./mcp/browser/sandbox-service";
import { engine } from "./office/engine/pool";
import { drainSheetBuilds } from "./office/previews/sheets";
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
    routes: CHEMINS_FACADE.map((route) => routesOf("mcp")(METHODES, route, handle)),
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
    fabriques: o.natives ?? NATIVE_FACTORIES,
    rappel: callback,
    journal: o.journal,
  });
  avertirFamillesIgnorees(tc, native?.familles.map((f) => f.famille) ?? [], o.journal);
  const facade: ContexteFacade = { natif: native, journal: o.journal };
  definirFabriqueAgent((bac) => new AgentClient(bac));
  if (callback.enabled) setProfileSource((uid) => callback.networkProfileOf(uid));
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
    cycle.auDemarrage("sweep of the abandoned uploads", () => boucleBalayage(o.journal, cycle.signalArret), {
      arrierePlan: true,
    });
    cycle.auDemarrage(
      "move of the former AX credentials to the vault",
      () => boucleRepriseAx(baseHote, callback, o.journal, cycle.signalArret),
      { arrierePlan: true },
    );
    cycle.alArret("computing threads (replacements, .docx)", arreterFilsCalcul);
    cycle.alArret("Office previews", drainSheetBuilds);
    cycle.alArret("Office engine", () => engine.close());
    cycle.alArret("Docker events subscription", arreterReadinessCache);
    cycle.auDemarrage("certificate authority of the sandboxes' browser relay", () => {
      instanceAuthority();
      const { mode, sandbox_users: sandboxUsers } = configFile().browser;
      if ((mode ?? null) !== null || (sandboxUsers ?? null) !== null)
        o.journal.info(
          "[browser] config.json: browser.mode and browser.sandbox_users are ignored, the browser always runs in each account's sandbox",
        );
    });
    cycle.alArret("relay of the sandboxes' browsers", closeBrowserRelays);
    const resume = resumeSandboxes(callback);
    const review = async (): Promise<void> => {
      await resume();
      await reviewNetworks();
    };
    cycle.auDemarrage(
      "sandboxes left running and their network profiles",
      async () => {
        await resume();
        await sweepLoop("network profile", networkSettings.liveMs, review, cycle.signalArret, o.journal);
      },
      { arrierePlan: true },
    );
    cycle.alArret("network of the sandboxes", closeNetwork);
    cycle.auDemarrage(
      "terminal clean-up",
      () => sweepLoop("idle terminal", TERMINAL_SWEEP_MS, sweepTerminals, cycle.signalArret, o.journal),
      { arrierePlan: true },
    );
    cycle.alArret("terminals", () => terminals.tuerTout());
    cycle.auDemarrage("port of the terminal gauge", () => {
      if (!usageBranchee())
        o.journal.warn("[PTY] sandbox usage reading not wired: the terminal's disk quota is not applied");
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
      createWebServersFamily(),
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
      engine.close();
      arreterReadinessCache();
      closeNetwork();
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

/** Background loop: one pass every `periodMs` until shutdown; an error is logged without stopping the loop. */
async function sweepLoop(
  what: string,
  periodMs: number,
  pass: () => Promise<void>,
  stop: AbortSignal,
  journal: Journal,
): Promise<void> {
  while (!stop.aborted) {
    try {
      await attendre(periodMs, undefined, { signal: stop, ref: false });
    } catch (e) {
      if (!stop.aborted && !estErreurAnnulation(e))
        journal.warn(`[CLEANUP] ${what} sweep stopped: ${e instanceof Error ? e.name : "error"}`);
      return;
    }
    try {
      await pass();
    } catch (e) {
      journal.warn(`[CLEANUP] ${what} sweep: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
