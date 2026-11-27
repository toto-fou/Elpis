// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-executeurs.ts — `/api/admin` des exécuteurs et des hôtes d'outils : réglages des bacs à sable, santé Docker, conteneurs des comptes, GC ; affectations et migration entre hôtes (shared_infra/routes/admin/executors.py, toolhosts.py). */
import { getUsernameById, readUserSettings, storedSettingsFromText } from "@elpis/auth";
import {
  argsRunPermis,
  chargerConfigBac,
  configuredImage,
  releveHote,
  verifierMontages,
} from "@elpis/sandbox/shared";
import {
  estDict,
  getPy,
  HttpError,
  intPy,
  lire,
  ouPy,
  poserCle,
  strPy,
  texteNet,
  warnThrottled,
  safeSlice,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import { hostAddresses } from "@elpis/security";
import type { HoteMachine } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";

import { lireConfigJson, modifierConfigJson } from "./config-sous-verrou";
import {
  actionConteneur,
  comptesDesProfils,
  configAssainie,
  conteneursPerimes,
  controleSante,
  etatDomaines,
  gcIdleContainers,
  listerConteneurs,
  profilsAssainis,
  vueExecuteurs,
} from "./executeurs";
import { hotesDeclares, listPlacements, migrateUser, sonderHote, unassign } from "./hotes-outils";
import type { Acteur } from "./hote-console";
import type { Journal } from "../journal";
import { auditerRequete as auditer } from "../audit-log/auditer";
import { resolveNetworkProfileId } from "../relay/identite";
import { assign, countsByHost } from "../relay/placement";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { syncUserMirror } from "../skills/bibliotheque";
import { corpsJsonValeurs, entrees, py, reponseJsonPy } from "@elpis/http";
import type { CoreModule } from "../core-module";

export interface DependancesAdminExecuteurs {
  readonly base: Base;
  readonly journal: Journal;
  /** `_sync_user_mirror` après une migration ; par défaut le miroir des skills du compte. */
  readonly synchroniserMiroir?: (uid: number) => Promise<void>;
  /** Relevé de la machine que montre la console (protection « hôte ») ; par défaut celui des relais. */
  readonly machine?: () => Promise<HoteMachine>;
}

function route(methode: DefinitionRoute["methode"], chemin: string, traiter: Traitement): DefinitionRoute {
  return { methode, chemin, processus: ["admin"], acces: "admin", traiter };
}

const idCompte = (req: FastifyRequest): number => entrees(req, { path: { user_id: py.int() } }).path.user_id;

/** Section `executors` de config.json relue fidèlement (`read_config_json() or {}`). */
function sectionExecuteurs(): unknown {
  return ouPy(getPy(lireConfigJson(), "executors"), {});
}

// ── Exécuteurs (executors.py) ────────────────────────────────────────────────

/** Montages d'`extra_run_args` vérifiés sur le disque avant l'écriture (400 sinon) ; le reste du filtre est celui de `configAssainie`. */
async function exigerMontages(bruts: unknown): Promise<void> {
  if (!Array.isArray(bruts)) return;
  const v = await verifierMontages(argsRunPermis(bruts.map((x) => strPy(x).trim()).filter(Boolean)).gardes);
  if (v.refus.length > 0) throw new HttpError(400, `extra_run_args : montage refusé : ${v.refus.join(", ")}`);
}

/** Compte de la session admin, au nom duquel l'hôte d'outils est appelé. */
const acteurDe = (req: FastifyRequest): Acteur | undefined => req.utilisateur;

async function enregistrer(dep: DependancesAdminExecuteurs, req: FastifyRequest): Promise<Dict> {
  const corps = corpsJsonValeurs(req);
  const nouveau = estDict(corps) ? getPy(corps, "executors") : null;
  if (!estDict(nouveau)) throw new HttpError(400, "Body invalide : besoin de {executors: {...}}");
  const avertissements: string[] = [];
  const profils = profilsAssainis(nouveau, avertissements);
  await exigerMontages(getPy(nouveau, "extra_run_args"));
  let assainie: Dict = {};
  await modifierConfigJson((cfg) => {
    assainie = configAssainie(nouveau, ouPy(getPy(cfg, "executors"), {}), profils);
    poserCle(cfg, "executors", assainie);
  });
  auditer(req, "admin.executors.update", { force_user_docker: assainie["force_user_docker"] });
  const perimes = await conteneursPerimes(
    acteurDe(req),
    profils,
    (uid) => readUserSettings(dep.base, uid),
    (reglages) => resolveNetworkProfileId(reglages),
    getPy(assainie, "allow_sudo", true) === true,
  );
  return { ok: true, config: assainie, warnings: avertissements, stale_containers: perimes };
}

/** Relevé de la machine pour la console, `null` s'il échoue. */
async function machineVue(
  dep: DependancesAdminExecuteurs,
): Promise<{ addresses: string[]; broadcasts: string[] } | null> {
  try {
    const { adresses, diffusions } = releveHote(await (dep.machine ?? hostAddresses)());
    return { addresses: adresses, broadcasts: diffusions };
  } catch (e) {
    warnThrottled("[admin] host network report unavailable", e);
    return null;
  }
}

/** Un hôte d'outils déclaré ailleurs que sur cette machine (URL ni en boucle locale ni sur une adresse relevée) : ses sandboxes ne reçoivent pas le relevé fait ici ; manifeste illisible : aucun. */
function hotesDistants(adresses: readonly string[]): boolean {
  let declares: ReturnType<typeof hotesDeclares>;
  try {
    declares = hotesDeclares();
  } catch (e) {
    warnThrottled("[admin] tool host manifest unreadable", e);
    return false;
  }
  for (const spec of declares.hotes.values()) {
    let nom: string;
    try {
      nom = new URL(texteNet(lire(spec, "url"))).hostname.replace(/^\[|\]$/gu, "").toLowerCase();
    } catch {
      continue;
    }
    if (nom !== "localhost" && nom !== "::1" && !nom.startsWith("127.") && !adresses.includes(nom))
      return true;
  }
  return false;
}

/** État du moment : adresses des domaines des profils en liste blanche, conteneurs en marche à recréer (réglages, ou adresses des domaines changées depuis leur création), comptes de chaque profil, relevé de la machine et présence d'hôtes d'outils distants. */
async function etat(dep: DependancesAdminExecuteurs, req: FastifyRequest): Promise<Dict> {
  const cfg = chargerConfigBac();
  const domaines = await etatDomaines(cfg.network_profiles);
  const perimes = await conteneursPerimes(
    acteurDe(req),
    cfg.network_profiles.map((p) => ({ ...p })),
    (uid) => readUserSettings(dep.base, uid),
    (reglages) => resolveNetworkProfileId(reglages),
    cfg.allow_sudo,
    domaines,
  );
  const lignes = await dep.base.all<{ id: number; username: string; settings_json: unknown }>(
    "SELECT id, username, settings_json FROM users ORDER BY username ASC",
  );
  const comptes = comptesDesProfils(
    lignes.map((l) => ({
      id: intPy(l.id),
      username: l.username,
      reglages: storedSettingsFromText(l.settings_json, intPy(l.id)),
    })),
    cfg.network_profiles,
    (reglages) => resolveNetworkProfileId(reglages),
  );
  const machine = await machineVue(dep);
  return {
    ok: true,
    domains_status: domaines,
    stale_containers: perimes,
    accounts: comptes,
    machine,
    remote_toolhosts: hotesDistants(machine?.addresses ?? []),
  };
}

async function sante(req: FastifyRequest): Promise<Dict> {
  chargerConfigBac();
  return controleSante(acteurDe(req), configuredImage(getPy(sectionExecuteurs(), "image")));
}

/** Arrêt ou destruction du bac d'un compte : 404 sans compte, configuration du bac relue, puis la commande par l'hôte d'outils sous verrou. */
async function actionBac(
  dep: DependancesAdminExecuteurs,
  req: FastifyRequest,
  action: "stop" | "destroy",
): Promise<Dict> {
  const uid = idCompte(req);
  const nom = await getUsernameById(dep.base, uid);
  if (!nom) throw new HttpError(404, `User ${uid} introuvable`);
  chargerConfigBac();
  await actionConteneur({ id: uid, username: nom }, action);
  auditer(req, `admin.sandbox.${action}`, { target_user_id: uid, target_username: nom });
  return { ok: true };
}

async function nettoyer(req: FastifyRequest): Promise<Dict> {
  const arretes = await gcIdleContainers(acteurDe(req), chargerConfigBac().idle_kill_hours);
  auditer(req, "admin.sandbox.gc", { stopped: arretes });
  return { ok: true, stopped: arretes };
}

// ── Hôtes d'outils (toolhosts.py) ────────────────────────────────────────────

async function hotes(dep: DependancesAdminExecuteurs, rep: FastifyReply): Promise<FastifyReply> {
  const { hotes: declares, placement } = hotesDeclares();
  const sondes = await Promise.all([...declares].map(([id, spec]) => sonderHote(id, spec)));
  const comptes = await countsByHost();
  for (const s of sondes) s["accounts"] = comptes.get(strPy(s["id"])) ?? 0;
  const affectations = await listPlacements(dep.base);
  for (const pl of affectations) {
    try {
      pl["username"] = (await getUsernameById(dep.base, intPy(pl["user_id"]))) || "";
    } catch (e) {
      warnThrottled("[admin] placement username lookup failed", e);
      pl["username"] = "";
    }
  }
  return reponseJsonPy(rep, {
    ok: true,
    hosts: sondes,
    placement: { ...placement },
    placements: affectations,
  });
}

/** `str((body or {}).get("host_id") or "").strip()` puis `_check_host` : 404 pour un hôte non déclaré. */
function hoteDemande(req: FastifyRequest): string {
  const hostId = strPy(ouPy(getPy(ouPy(corpsJsonValeurs(req), {}), "host_id"), "")).trim();
  if (!hotesDeclares().hotes.has(hostId)) throw new HttpError(404, `hôte inconnu : ${hostId}`);
  return hostId;
}

async function affecter(req: FastifyRequest): Promise<Dict> {
  const uid = idCompte(req);
  const hostId = hoteDemande(req);
  await assign(uid, hostId);
  auditer(req, "admin.toolhosts.assign", { user_id: uid, host_id: hostId });
  return { ok: true, user_id: uid, host_id: hostId };
}

async function migrer(dep: DependancesAdminExecuteurs, req: FastifyRequest): Promise<Dict> {
  const uid = idCompte(req);
  const hostId = hoteDemande(req);
  let res: Dict;
  try {
    res = await migrateUser(uid, hostId, dep.synchroniserMiroir ?? syncUserMirror);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    dep.journal.warn(`[toolhosts] migration de ${uid} vers ${hostId} : ${safeSlice(message, 0, 300)}`);
    throw new HttpError(502, `migration impossible : ${message}`);
  }
  auditer(req, "admin.toolhosts.migrate", {
    user_id: uid,
    ...Object.fromEntries(Object.entries(res).filter(([k]) => k !== "ok")),
  });
  return res;
}

async function desaffecter(dep: DependancesAdminExecuteurs, req: FastifyRequest): Promise<Dict> {
  const uid = idCompte(req);
  await unassign(dep.base, uid);
  auditer(req, "admin.toolhosts.unassign", { user_id: uid });
  return { ok: true };
}

export function creerFamilleAdminExecuteurs(dep: DependancesAdminExecuteurs): Famille {
  return {
    nom: "admin-executeurs",
    routes: [
      route("GET", "/api/admin/executors", (_req, rep) =>
        reponseJsonPy(rep, vueExecuteurs(lireConfigJson())),
      ),
      route("POST", "/api/admin/executors", (req) => enregistrer(dep, req)),
      route("GET", "/api/admin/executors/healthcheck", (req) => sante(req)),
      route("GET", "/api/admin/executors/status", (req) => etat(dep, req)),
      route("GET", "/api/admin/sandbox/containers", async (req, rep) =>
        reponseJsonPy(rep, await listerConteneurs(acteurDe(req))),
      ),
      route("POST", "/api/admin/sandbox/containers/:user_id/stop", (req) => actionBac(dep, req, "stop")),
      route("DELETE", "/api/admin/sandbox/containers/:user_id", (req) => actionBac(dep, req, "destroy")),
      route("POST", "/api/admin/sandbox/gc", (req) => nettoyer(req)),
      route("GET", "/api/admin/toolhosts", (_req, rep) => hotes(dep, rep)),
      route("POST", "/api/admin/toolhosts/placements/:user_id", (req) => affecter(req)),
      route("POST", "/api/admin/toolhosts/placements/:user_id/migrate", (req) => migrer(dep, req)),
      route("DELETE", "/api/admin/toolhosts/placements/:user_id", (req) => desaffecter(dep, req)),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-executors",
  routes: (ctx) =>
    creerFamilleAdminExecuteurs({ base: ctx.base, journal: ctx.journal.child({ domaine: "admin" }) }),
};
