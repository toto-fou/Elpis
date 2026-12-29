// SPDX-License-Identifier: MIT
/** apps/core/src/composition.ts — base of a core process: authentication, guards, lifecycle and event bus; the modules of the process (`modules-main.ts`, `modules-admin.ts`) wire their ports and routes onto it. */
import { creerGardes, dependancesParDefaut, installerAuth, mandatairesDuJournal } from "@elpis/auth";
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import type { Base } from "@elpis/db";
import { auditKeyRequired, configureAudit, defaultAuditDir, defaultAuditKeyPath } from "@elpis/security";

import type { Extension } from "./app";
import {
  moduleBusHooks,
  moduleExtensions,
  moduleRoutes,
  stopAccountEverywhere,
  validateModules,
  wireModules,
} from "./core-module";
import type { BusHooks, CoreContext, CoreModule, MemoKey, OptionsComposition } from "./core-module";
import { SORTANT_OIDC } from "./identity/oidc/configuration";
import { CycleDeVie } from "./cycle";
import { jetonServiceDuManifeste } from "./identity/service-token";
import { fraicheursDe, lecteurActifs } from "./identity/fraicheur";
import { lireReglagesAuth } from "./identity/reglages";
import { sessionAdmise } from "./identity/session";
import { brancherEvenements, sharedLogPath, sharedLogWriter, SOURCE_REDEMARRAGE } from "./events";
import type { Evenements } from "./events";
import type { Journal } from "./journal";
import { installerRefusGeneriques, signalerRefusAuth } from "./audit-log/auditer";
import type { ModeApp } from "./mode";
import { processWriter, accessLog } from "./observability/access-log";
import { installerMaintenance } from "./ops/bascule";
import type { Famille, Gardes } from "./routes";

export type { OptionsComposition } from "./core-module";

export interface Composition {
  readonly extensions: readonly Extension[];
  readonly gardes: Gardes;
  readonly familles: readonly Famille[];
  /** Process bus: `/api/system-events` stream, internal channel, revocation, broadcast to every process. */
  readonly events: Evenements;
}

/** `APP_SERVICE` (set by `elpis`) in lower case, else the mode: label of the process in the audit and the shared log. */
export function processService(mode: ModeApp, env: NodeJS.ProcessEnv = process.env): string {
  return (env["APP_SERVICE"] ?? mode).toLowerCase() || mode;
}

/** Security log of the process: the service is `APP_SERVICE` (set by `elpis`) or the mode, the fallback folder is in the data folder. */
export function configureCoreAudit(
  mode: ModeApp,
  journal: Journal,
  env: NodeJS.ProcessEnv = process.env,
): void {
  try {
    configureAudit({
      service: processService(mode, env),
      auditDir: defaultAuditDir(env),
      hmacKeyPath: defaultAuditKeyPath(env),
      cleRequise: auditKeyRequired(env),
    });
  } catch (e) {
    journal.warn({ err: e }, "[audit] configuration failed: audit runs without HMAC signature");
  }
}

/** Process bus: shared log written and followed for the staff, `model_status` access; in main only, model probe (admin stream and channel) and revocation down to relayed terminals. */
function wireBus(
  mode: ModeApp,
  cycle: CycleDeVie,
  auth: DependancesAuth,
  journal: Journal,
  hooks: BusHooks,
  stopExecutions: (uid: number) => number,
): Evenements {
  const logPath = sharedLogPath();
  let writeLog = processWriter(logPath);
  if (writeLog === null) {
    const ownWriter = sharedLogWriter(logPath, processService(mode));
    cycle.alArret("shared log", () => ownWriter.close());
    writeLog = ownWriter;
  }
  const shared = {
    cycle,
    auth,
    journal: journal.child({ domaine: "evenements" }),
    cheminJournal: logPath,
    ecrireJournal: writeLog,
    ...(hooks.canSeeModels === undefined ? {} : { peutVoirModeles: hooks.canSeeModels }),
  };
  if (mode === "admin") return brancherEvenements({ ...shared, mode });
  return brancherEvenements({
    ...shared,
    mode,
    ...(hooks.onStreamOpen === undefined ? {} : { surOuvertureFlux: hooks.onStreamOpen }),
    redemarrage: SOURCE_REDEMARRAGE,
    ...(hooks.closeTerminals === undefined ? {} : { fermerTerminaux: hooks.closeTerminals }),
    arreterExecutions: stopExecutions,
    ...(hooks.onModelsRefresh === undefined ? {} : { rafraichirModeles: hooks.onModelsRefresh }),
  });
}

type EagerContext = Pick<
  CoreContext,
  "mode" | "base" | "journal" | "auth" | "cycle" | "isLocalLoginAdminsOnly" | "activeProviders"
>;

/** The context of one composition; `setEvents` publishes the bus once it is built. */
function createContext(eager: EagerContext): { ctx: CoreContext; setEvents: (events: Evenements) => void } {
  let bus: Evenements | undefined;
  const memoised = new Map<symbol, unknown>();
  const provided = new Map<symbol, unknown>();
  const ctx: CoreContext = {
    ...eager,
    get events() {
      if (bus === undefined) throw new Error(`context field 'events' is read before the 'bus' stage`);
      return bus;
    },
    memo<T>(key: MemoKey<T>, make: () => T): T {
      if (memoised.has(key.id)) return memoised.get(key.id) as T;
      const value = make();
      memoised.set(key.id, value);
      return value;
    },
    provide<T>(key: MemoKey<T>, value: T): void {
      if (provided.has(key.id)) throw new Error(`context object '${key.id.description}' is provided twice`);
      provided.set(key.id, value);
    },
    require<T>(key: MemoKey<T>): T {
      if (!provided.has(key.id))
        throw new Error(`context object '${key.id.description}' is read before it is provided`);
      return provided.get(key.id) as T;
    },
    find<T>(key: MemoKey<T>): T | undefined {
      return provided.get(key.id) as T | undefined;
    },
  };
  return { ctx, setEvents: (events) => void (bus = events) };
}

/** The features of one process, which loads them alone: the chat never loads the console's code, nor the console the conversation engine. */
async function processModules(mode: ModeApp): Promise<readonly CoreModule[]> {
  return (mode === "admin" ? await import("./modules-admin") : await import("./modules-main")).MODULES;
}

/** What `creerApp` mounts for this mode: the base, then the ports, extensions and route families of the modules. */
export async function composeCore(
  mode: ModeApp,
  base: Base,
  journal: Journal,
  dep: DependancesAuth & DependancesJetons = dependancesParDefaut(base, jetonServiceDuManifeste),
  options: OptionsComposition = {},
): Promise<Composition> {
  configureCoreAudit(mode, journal);
  const accountsLog = journal.child({ domaine: "comptes" });
  const isLocalLoginReserved = (): boolean => lireReglagesAuth().local.mode === "admins";
  const activeProviders = lecteurActifs(base, () => dep.attributsCookie().https_only === true);
  const auth: DependancesAuth & DependancesJetons = {
    fraicheursFournisseurs: fraicheursDe(activeProviders),
    localReserveAuxAdmins: isLocalLoginReserved,
    avertir: (message, error) => accountsLog.warn({ err: error }, message),
    informer: (message) => accountsLog.info(message),
    signalerRefus: signalerRefusAuth,
    sessionAdmise,
    ...dep,
  };
  const cycle = options.cycle ?? new CycleDeVie(journal.child({ domaine: "cycle" }));
  const modules = options.modules ?? (await processModules(mode));
  validateModules(modules);
  const { ctx, setEvents } = createContext({
    mode,
    base,
    journal,
    auth,
    cycle,
    isLocalLoginAdminsOnly: isLocalLoginReserved,
    activeProviders,
  });
  if (options.oidcOutbound !== undefined) ctx.provide(SORTANT_OIDC, options.oidcOutbound);
  wireModules(modules, ctx, "auth");
  wireModules(modules, ctx, "scheduler");
  wireModules(modules, ctx, "relay");
  const bus = wireBus(mode, cycle, auth, journal, moduleBusHooks(modules, ctx), (uid) =>
    stopAccountEverywhere(modules, ctx, uid),
  );
  setEvents(bus);
  wireModules(modules, ctx, "bus");
  wireModules(modules, ctx, "jobs");
  return {
    extensions: [
      ...(processWriter() === null
        ? []
        : [accessLog({ service: processService(mode), trustedProxies: mandatairesDuJournal() })]),
      (app) => installerMaintenance(app),
      (app) => installerAuth(app, auth),
      (app) => installerRefusGeneriques(app),
      ...moduleExtensions(modules, ctx),
    ],
    gardes: creerGardes(auth),
    familles: moduleRoutes(modules, ctx),
    events: bus,
  };
}
