// SPDX-License-Identifier: MIT
/** apps/core/src/composition.ts — base of a core process: authentication, guards, lifecycle, event bus, relay, jobs and scheduler; the modules of `modules.ts` wire their ports and routes onto it. */
import {
  creerGardes,
  dependancesParDefaut,
  installerAuth,
  lireFraicheurs,
  mandatairesDuJournal,
} from "@elpis/auth";
import type { DependancesAuth, DependancesJetons, Fraicheurs } from "@elpis/auth";
import type { Base } from "@elpis/db";
import { auditKeyRequired, configureAudit, defaultAuditDir, defaultAuditKeyPath } from "@elpis/security";

import type { Extension } from "./app";
import {
  moduleBusHooks,
  moduleExtensions,
  moduleRoutes,
  stopAccountEverywhere,
  validateModules,
  WIRE_STAGES,
  wireModules,
} from "./core-module";
import type { CoreContext, MemoKey, OptionsComposition, WireStage } from "./core-module";
import { SORTANT_OIDC } from "./identity/oidc/configuration";
import { CycleDeVie } from "./cycle";
import { jetonServiceDuManifeste } from "./identity/service-token";
import { fraicheursDe, lecteurActifs } from "./identity/fraicheur";
import { lireReglagesAuth } from "./identity/reglages";
import { sessionAdmise } from "./identity/session";
import { brancherEvenements, sharedLogPath, sharedLogWriter, SOURCE_REDEMARRAGE } from "./events";
import type { Evenements } from "./events";
import type { BusHooks } from "./core-module";
import { brancherJobs } from "./jobs/branchements";
import type { ServiceJobs } from "./jobs/service";
import type { Journal } from "./journal";
import { installerRefusGeneriques, signalerRefusAuth } from "./audit-log/auditer";
import type { ModeApp } from "./mode";
import { processWriter, accessLog } from "./observability/access-log";
import { installerMaintenance } from "./ops/bascule";
import { creerRelais } from "./relay";
import type { Relais } from "./relay";
import type { Famille, Gardes } from "./routes";
import { installLeader, ProcessLeader } from "./routines/leader";
import { installScheduler, Scheduler } from "./routines/scheduler";
import { CORE_MODULES } from "./modules";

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

/** Security journal of the process: the service is `APP_SERVICE` (set by `elpis`) or the mode, the fallback folder is in the data folder. */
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
    journal.warn({ err: e }, "[audit] configuration impossible : audit sans signature HMAC");
  }
}

/** Process bus: shared log written and followed for the staff, `model_status` access; in main only, model probe (admin stream and channel) and revocation down to relayed terminals. */
function wireBus(
  mode: ModeApp,
  cycle: CycleDeVie,
  auth: DependancesAuth,
  journal: Journal,
  relay: Relais | undefined,
  hooks: BusHooks,
  stopExecutions: (uid: number) => number,
): Evenements {
  const logPath = sharedLogPath();
  let writeLog = processWriter(logPath);
  if (writeLog === null) {
    const ownWriter = sharedLogWriter(logPath, processService(mode));
    cycle.alArret("journal commun", () => ownWriter.close());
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
    fermerTerminaux: (uid, sid) => relay?.fermerTerminauxDuCompte(uid, sid) ?? 0,
    arreterExecutions: stopExecutions,
    ...(hooks.onModelsRefresh === undefined ? {} : { rafraichirModeles: hooks.onModelsRefresh }),
  });
}

/** Routine scheduler: in main only, one leader across processes (lock released as soon as the stop is announced), started with the lifecycle, runs drained at stop. */
function wireScheduler(
  mode: ModeApp,
  base: Base,
  cycle: CycleDeVie,
  freshness?: () => Promise<Fraicheurs>,
  localReserved?: () => boolean,
): Scheduler {
  const leader = new ProcessLeader({ stopSignal: cycle.signalArret });
  const scheduler = new Scheduler({
    base,
    leader,
    ...(freshness === undefined ? {} : { freshness }),
    ...(localReserved === undefined ? {} : { localReserved }),
  });
  if (mode !== "main") return scheduler;
  installLeader(leader);
  installScheduler(scheduler);
  cycle.auDemarrage("planificateur des routines", () => scheduler.start(cycle.signalArret), {
    modes: ["main"],
    arrierePlan: true,
  });
  cycle.alArret("planificateur des routines", () => scheduler.stop());
  return scheduler;
}

type EagerContext = Pick<
  CoreContext,
  "mode" | "base" | "journal" | "auth" | "cycle" | "isLocalLoginAdminsOnly" | "activeProviders"
>;

/** The context of one composition and the slots the base fills as its boot advances. */
function createContext(eager: EagerContext): {
  ctx: CoreContext;
  built: { scheduler?: Scheduler; relay?: Relais; events?: Evenements; jobs?: ServiceJobs | null };
  reach: (stage: WireStage) => void;
} {
  let reached = -1;
  const reach = (stage: WireStage): void => {
    reached = WIRE_STAGES.indexOf(stage);
  };
  const built: { scheduler?: Scheduler; relay?: Relais; events?: Evenements; jobs?: ServiceJobs | null } = {};
  const memoised = new Map<symbol, unknown>();
  const provided = new Map<symbol, unknown>();
  const ctx: CoreContext = {
    ...eager,
    get scheduler() {
      return built.scheduler ?? notReached("scheduler", "scheduler");
    },
    get relay() {
      return reached >= WIRE_STAGES.indexOf("relay") ? built.relay : notReached("relay", "relay");
    },
    get events() {
      return built.events ?? notReached("events", "bus");
    },
    get jobs() {
      return built.jobs === undefined ? notReached("jobs", "jobs") : built.jobs;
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
  return { ctx, built, reach };
}

/** A late context field read before its stage is a wiring defect. */
function notReached(field: string, stage: WireStage): never {
  throw new Error(`context field '${field}' is read before the '${stage}' stage`);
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
  const modules = options.modules ?? CORE_MODULES;
  validateModules(modules);
  const { ctx, built, reach } = createContext({
    mode,
    base,
    journal,
    auth,
    cycle,
    isLocalLoginAdminsOnly: isLocalLoginReserved,
    activeProviders,
  });
  if (options.oidcOutbound !== undefined) ctx.provide(SORTANT_OIDC, options.oidcOutbound);
  reach("auth");
  wireModules(modules, ctx, "auth");
  built.scheduler = wireScheduler(mode, base, cycle, async () => lireFraicheurs(auth), isLocalLoginReserved);
  reach("scheduler");
  wireModules(modules, ctx, "scheduler");
  const relay =
    mode === "main"
      ? creerRelais({
          journal: journal.child({ domaine: "sandbox-relay" }),
          arret: cycle.signalArret,
          auth,
        })
      : undefined;
  if (relay !== undefined) {
    built.relay = relay;
    cycle.alArret("relais vers l'hôte d'outils", () => relay.fermer());
  }
  reach("relay");
  wireModules(modules, ctx, "relay");
  const bus = wireBus(mode, cycle, auth, journal, relay, moduleBusHooks(modules, ctx), (uid) =>
    stopAccountEverywhere(modules, ctx, uid),
  );
  built.events = bus;
  reach("bus");
  wireModules(modules, ctx, "bus");
  built.jobs =
    mode === "main"
      ? brancherJobs(base, cycle, (m) => bus.diffuserPartout(m), {
          acces: {
            fraicheursFournisseurs: async () => lireFraicheurs(auth),
            localReserveAuxAdmins: isLocalLoginReserved,
          },
        })
      : null;
  reach("jobs");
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
