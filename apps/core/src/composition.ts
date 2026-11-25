// SPDX-License-Identifier: MIT
/** apps/core/src/composition.ts — socle d'un process du core : authentification, gardes, cycle de vie, bus d'événements, relais, tâches de fond et planificateur ; les modules de `modules.ts` y branchent leurs ports et leurs routes. */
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
import { moduleExtensions, moduleRoutes, WIRE_STAGES, wireModules } from "./core-module";
import type { CoreContext, MemoKey, OptionsComposition, WireStage } from "./core-module";
import { CycleDeVie } from "./cycle";
import { jetonServiceDuManifeste } from "./familles/interne-toolhost";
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
import { brancherJobs } from "./jobs/branchements";
import type { ServiceJobs } from "./jobs/service";
import type { Journal } from "./journal";
import { installerRefusGeneriques, signalerRefusAuth } from "./journal-securite/auditer";
import { peutVoirModeles, rafraichirModeles, surOuvertureFlux } from "./llm/cache-modeles";
import type { ModeApp } from "./mode";
import { ecrivainDuProcess, journalAcces } from "./observabilite/journal-acces";
import { installerMaintenance } from "./ops/bascule";
import { annulerEnFondDuCompte } from "./outils/integres/task/fond";
import { creerRelais } from "./relais";
import type { Relais } from "./relais";
import type { Famille, Gardes } from "./routes";
import { installerMeneur, Meneur } from "./routines/meneur";
import { installerPlanificateur, Planificateur, planificateurDuProcess } from "./routines/planificateur";
import { arreterToursDuCompte } from "./tour/etat";
import { jobsTour } from "./tour/ports-jobs";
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
    peutVoirModeles,
  };
  if (mode === "admin") return brancherEvenements({ ...commun, mode });
  return brancherEvenements({
    ...commun,
    mode,
    surOuvertureFlux,
    redemarrage: SOURCE_REDEMARRAGE,
    fermerTerminaux: (uid, sid) => relais?.fermerTerminauxDuCompte(uid, sid) ?? 0,
    arreterExecutions: (uid) => arreterExecutionsDuCompte(uid),
    rafraichirModeles,
  });
}

/** Coupe tout ce que le compte fait dans ce process (tours, runs de routine, sous-agents en fond) et oublie ses réveils en attente ; nombre d'exécutions coupées. */
function arreterExecutionsDuCompte(uid: number): number {
  jobsTour()?.oublierCompte(uid);
  return (
    arreterToursDuCompte(uid) +
    (planificateurDuProcess()?.arreterCompte(uid) ?? 0) +
    annulerEnFondDuCompte(uid)
  );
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

/** Build state of the base, read by the context getters: a late field read before its stage is a wiring defect. */
function notReached(field: string, stage: WireStage): never {
  throw new Error(`context field '${field}' is read before the '${stage}' stage`);
}

/** Ce que `creerApp` monte pour ce mode ; les modules de `modules.ts` y ajoutent leurs ports, extensions et familles. */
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
  let reached = -1;
  const reach = (stage: WireStage): void => {
    reached = WIRE_STAGES.indexOf(stage);
  };
  const isReached = (stage: WireStage): boolean => reached >= WIRE_STAGES.indexOf(stage);
  const built: {
    planificateur?: Planificateur;
    relais?: Relais;
    evenements?: Evenements;
    jobs?: ServiceJobs | null;
  } = {};
  const memoised = new Map<symbol, unknown>();
  const ctx: CoreContext = {
    mode,
    base,
    journal,
    racine,
    auth,
    cycle,
    options,
    localReserveAuxAdmins,
    fournisseursActifs,
    get planificateur() {
      return built.planificateur ?? notReached("planificateur", "scheduler");
    },
    get relais() {
      return isReached("relay") ? built.relais : notReached("relais", "relay");
    },
    get evenements() {
      return built.evenements ?? notReached("evenements", "bus");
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
  };
  reach("auth");
  await wireModules(CORE_MODULES, ctx, "auth");
  built.planificateur = brancherPlanificateur(
    mode,
    base,
    cycle,
    async () => lireFraicheurs(auth),
    localReserveAuxAdmins,
  );
  reach("scheduler");
  await wireModules(CORE_MODULES, ctx, "scheduler");
  const relais =
    mode === "main"
      ? creerRelais({
          journal: journal.child({ domaine: "sandbox-relay" }),
          arret: cycle.signalArret,
          auth,
        })
      : undefined;
  if (relais !== undefined) {
    built.relais = relais;
    cycle.alArret("relais vers l'hôte d'outils", () => relais.fermer());
  }
  reach("relay");
  await wireModules(CORE_MODULES, ctx, "relay");
  const bus = brancherBus(mode, cycle, auth, journal, racine, relais);
  built.evenements = bus;
  reach("bus");
  await wireModules(CORE_MODULES, ctx, "bus");
  built.jobs =
    mode === "main"
      ? brancherJobs(base, cycle, (m) => bus.diffuserPartout(m), {
          acces: { fraicheursFournisseurs: async () => lireFraicheurs(auth), localReserveAuxAdmins },
        })
      : null;
  reach("jobs");
  await wireModules(CORE_MODULES, ctx, "jobs");
  return {
    extensions: [
      ...(ecrivainDuProcess() === null
        ? []
        : [journalAcces({ service: serviceDuProcess(mode), mandataires: mandatairesDuJournal() })]),
      (app) => installerMaintenance(app),
      (app) => installerAuth(app, auth),
      (app) => installerRefusGeneriques(app),
      ...moduleExtensions(CORE_MODULES, ctx),
    ],
    gardes: creerGardes(auth),
    familles: moduleRoutes(CORE_MODULES, ctx),
    evenements: bus,
  };
}
