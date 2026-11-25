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
import { racineDepot } from "@elpis/config";
import type { Base } from "@elpis/db";
import { auditCleRequise, configureAudit, defaultAuditDir, defaultAuditKeyPath } from "@elpis/securite";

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
import { SORTANT_OIDC } from "./identite/oidc/configuration";
import { CycleDeVie } from "./cycle";
import { jetonServiceDuManifeste } from "./identite/service-token";
import { fraicheursDe, lecteurActifs } from "./identite/fraicheur";
import { lireReglagesAuth } from "./identite/reglages";
import { sessionAdmise } from "./identite/session";
import {
  brancherEvenements,
  cheminJournalCommun,
  ecrivainJournalCommun,
  SOURCE_REDEMARRAGE,
} from "./evenements";
import type { Evenements } from "./evenements";
import type { BusHooks } from "./core-module";
import { brancherJobs } from "./jobs/branchements";
import type { ServiceJobs } from "./jobs/service";
import type { Journal } from "./journal";
import { installerRefusGeneriques, signalerRefusAuth } from "./journal-securite/auditer";
import type { ModeApp } from "./mode";
import { ecrivainDuProcess, journalAcces } from "./observabilite/journal-acces";
import { installerMaintenance } from "./ops/bascule";
import { creerRelais } from "./relais";
import type { Relais } from "./relais";
import type { Famille, Gardes } from "./routes";
import { installerMeneur, Meneur } from "./routines/meneur";
import { installerPlanificateur, Planificateur } from "./routines/planificateur";
import { CORE_MODULES } from "./modules";

export type { OptionsComposition } from "./core-module";

export interface Composition {
  readonly extensions: readonly Extension[];
  readonly gardes: Gardes;
  readonly familles: readonly Famille[];
  /** Bus du process : flux `/api/system-events`, canal interne, révocation, diffusion à tous les process. */
  readonly evenements: Evenements;
}

/** `APP_SERVICE` (posé par `elpis`) en minuscules, sinon le mode : étiquette du process dans l'audit et le journal commun. */
export function serviceDuProcess(mode: ModeApp, env: NodeJS.ProcessEnv = process.env): string {
  return (env["APP_SERVICE"] ?? mode).toLowerCase() || mode;
}

/** Journal d'audit du process : service `APP_SERVICE` (posé par `elpis`) ou le mode, dossier de repli sous la racine du dépôt. */
export function configurerAuditDuCore(
  mode: ModeApp,
  journal: Journal,
  env: NodeJS.ProcessEnv = process.env,
): void {
  try {
    configureAudit({
      service: serviceDuProcess(mode, env),
      auditDir: defaultAuditDir(env, racineDepot()),
      hmacKeyPath: defaultAuditKeyPath(env),
      cleRequise: auditCleRequise(env),
    });
  } catch (e) {
    journal.warn({ err: e }, "[audit] configuration impossible : audit sans signature HMAC");
  }
}

/** Bus du process : journal commun écrit et suivi pour le staff, accès aux `model_status` ; dans main seul, sonde des modèles (flux et canal de l'admin) et révocation jusqu'aux terminaux relayés. */
function brancherBus(
  mode: ModeApp,
  cycle: CycleDeVie,
  auth: DependancesAuth,
  journal: Journal,
  racine: string,
  relais: Relais | undefined,
  hooks: BusHooks,
  arreterExecutions: (uid: number) => number,
): Evenements {
  const cheminJournal = cheminJournalCommun(racine);
  let ecrireJournal = ecrivainDuProcess(cheminJournal);
  if (ecrireJournal === null) {
    const propre = ecrivainJournalCommun(cheminJournal, serviceDuProcess(mode));
    cycle.alArret("journal commun", () => propre.fermer());
    ecrireJournal = propre;
  }
  const commun = {
    cycle,
    auth,
    journal: journal.child({ domaine: "evenements" }),
    cheminJournal,
    ecrireJournal,
    ...(hooks.canSeeModels === undefined ? {} : { peutVoirModeles: hooks.canSeeModels }),
  };
  if (mode === "admin") return brancherEvenements({ ...commun, mode });
  return brancherEvenements({
    ...commun,
    mode,
    ...(hooks.onStreamOpen === undefined ? {} : { surOuvertureFlux: hooks.onStreamOpen }),
    redemarrage: SOURCE_REDEMARRAGE,
    fermerTerminaux: (uid, sid) => relais?.fermerTerminauxDuCompte(uid, sid) ?? 0,
    arreterExecutions,
    ...(hooks.onModelsRefresh === undefined ? {} : { rafraichirModeles: hooks.onModelsRefresh }),
  });
}

/** Planificateur des routines : dans main seul, leader unique entre process (verrou rendu dès l'annonce de l'arrêt), démarré au cycle, runs drainés à l'arrêt. */
export function brancherPlanificateur(
  mode: ModeApp,
  base: Base,
  cycle: CycleDeVie,
  fraicheurs?: () => Promise<Fraicheurs>,
  localReserve?: () => boolean,
): Planificateur {
  const meneur = new Meneur({ arret: cycle.signalArret });
  const planificateur = new Planificateur({
    base,
    meneur,
    ...(fraicheurs === undefined ? {} : { fraicheurs }),
    ...(localReserve === undefined ? {} : { localReserve }),
  });
  if (mode !== "main") return planificateur;
  installerMeneur(meneur);
  installerPlanificateur(planificateur);
  cycle.auDemarrage("planificateur des routines", () => planificateur.demarrer(cycle.signalArret), {
    modes: ["main"],
    arrierePlan: true,
  });
  cycle.alArret("planificateur des routines", () => planificateur.arreter());
  return planificateur;
}

type EagerContext = Pick<
  CoreContext,
  "mode" | "base" | "journal" | "root" | "auth" | "cycle" | "isLocalLoginAdminsOnly" | "activeProviders"
>;

/** The context of one composition and the slots the base fills as its boot advances. */
function creerContexte(eager: EagerContext): {
  ctx: CoreContext;
  built: { scheduler?: Planificateur; relay?: Relais; events?: Evenements; jobs?: ServiceJobs | null };
  reach: (stage: WireStage) => void;
} {
  let reached = -1;
  const reach = (stage: WireStage): void => {
    reached = WIRE_STAGES.indexOf(stage);
  };
  const built: { scheduler?: Planificateur; relay?: Relais; events?: Evenements; jobs?: ServiceJobs | null } =
    {};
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
export async function composer(
  mode: ModeApp,
  base: Base,
  journal: Journal,
  dep: DependancesAuth & DependancesJetons = dependancesParDefaut(base, jetonServiceDuManifeste),
  racine: string = racineDepot(),
  options: OptionsComposition = {},
): Promise<Composition> {
  configurerAuditDuCore(mode, journal);
  const jc = journal.child({ domaine: "comptes" });
  const localReserveAuxAdmins = (): boolean => lireReglagesAuth().local.mode === "admins";
  const fournisseursActifs = lecteurActifs(base, () => dep.attributsCookie().https_only === true);
  const auth: DependancesAuth & DependancesJetons = {
    fraicheursFournisseurs: fraicheursDe(fournisseursActifs),
    localReserveAuxAdmins,
    avertir: (message, erreur) => jc.warn({ err: erreur }, message),
    informer: (message) => jc.info(message),
    signalerRefus: signalerRefusAuth,
    sessionAdmise,
    ...dep,
  };
  const cycle = options.cycle ?? new CycleDeVie(journal.child({ domaine: "cycle" }));
  const modules = options.modules ?? CORE_MODULES;
  validateModules(modules);
  const { ctx, built, reach } = creerContexte({
    mode,
    base,
    journal,
    root: racine,
    auth,
    cycle,
    isLocalLoginAdminsOnly: localReserveAuxAdmins,
    activeProviders: fournisseursActifs,
  });
  if (options.sortantOidc !== undefined) ctx.provide(SORTANT_OIDC, options.sortantOidc);
  reach("auth");
  wireModules(modules, ctx, "auth");
  built.scheduler = brancherPlanificateur(
    mode,
    base,
    cycle,
    async () => lireFraicheurs(auth),
    localReserveAuxAdmins,
  );
  reach("scheduler");
  wireModules(modules, ctx, "scheduler");
  const relais =
    mode === "main"
      ? creerRelais({
          journal: journal.child({ domaine: "sandbox-relay" }),
          arret: cycle.signalArret,
          auth,
        })
      : undefined;
  if (relais !== undefined) {
    built.relay = relais;
    cycle.alArret("relais vers l'hôte d'outils", () => relais.fermer());
  }
  reach("relay");
  wireModules(modules, ctx, "relay");
  const bus = brancherBus(mode, cycle, auth, journal, racine, relais, moduleBusHooks(modules, ctx), (uid) =>
    stopAccountEverywhere(modules, ctx, uid),
  );
  built.events = bus;
  reach("bus");
  wireModules(modules, ctx, "bus");
  built.jobs =
    mode === "main"
      ? brancherJobs(base, cycle, (m) => bus.diffuserPartout(m), {
          acces: { fraicheursFournisseurs: async () => lireFraicheurs(auth), localReserveAuxAdmins },
        })
      : null;
  reach("jobs");
  wireModules(modules, ctx, "jobs");
  return {
    extensions: [
      ...(ecrivainDuProcess() === null
        ? []
        : [journalAcces({ service: serviceDuProcess(mode), mandataires: mandatairesDuJournal() })]),
      (app) => installerMaintenance(app),
      (app) => installerAuth(app, auth),
      (app) => installerRefusGeneriques(app),
      ...moduleExtensions(modules, ctx),
    ],
    gardes: creerGardes(auth),
    familles: moduleRoutes(modules, ctx),
    evenements: bus,
  };
}
