// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/routes.ts — `/api/mcp` : dossiers déjà déposés (suppression seule ; plus de dépôt ni de liste), catégories d'outils, serveurs du manifeste, bibliothèque partagée (écriture admin, stdio refusé), bouton « Tester » (shared_infra/mcp/panel.py). */
import { rmSync, statSync } from "node:fs";

import { ligneUtilisateur, readUserSettings } from "@elpis/auth";
import {
  arrondiPy,
  estDict,
  getPy,
  HttpError,
  messageErreurOs,
  reprPy,
  strPy,
  veritePy,
  warnThrottled,
  isErrno,
  bestEffort,
  safeSlice,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, realpathPy } from "@elpis/config";
import type { Base } from "@elpis/db";
import {
  AUTH_MODES,
  course,
  createShared,
  DEFAULT_HEADER_NAME,
  deleteShared,
  etatSansSecret,
  getShared,
  headerNameOk,
  HTTP_TYPES,
  InvalidPair,
  invaliderMcp,
  listShared,
  load as chargerManifeste,
  mergePersonalMcp,
  personalToConfig,
  rawShared,
  readStoredServer,
  readStoredServers,
  resolveConfig,
  sanitizePairs,
  secretsPartage,
  secretsPerso,
  SERVER_TYPES,
  sharedId,
  signalBorne,
  UrlNotAllowed,
  STDIO_REFUSE,
  StdioRefused,
  updateShared,
} from "@elpis/mcp";
import type { ActeurMcp, ChampsPartage, ClientMcp, ConfigMcp, EtatSecrets } from "@elpis/mcp";
import type { FastifyRequest } from "fastify";

import { ipDeRequete } from "../../audit-log/auditer";
import { getCategories, toolInfo } from "../categories";
import { friendlyMcpError, masquerAdresse, resoudreClientMcp } from "./clients";
import type { Famille } from "../../routes";
import { refusMcpEnHttp } from "../../secrets/mcp";
import { utilisateur } from "../../accounts/routes";
import { corpsJson, entrees, py } from "@elpis/http";
import type { CoreModule } from "../../core-module";
import { brancherGardeUrl } from "@elpis/mcp";
import { blockRemoteUrlReason } from "@elpis/security";
import { brancherCoffreMcpDuCore } from "../../secrets/mcp";
import type { CycleDeVie } from "../../cycle";
import type { ModeApp } from "../../mode";
import { prechaufferOutilsMcp } from "./clients";
import { comptesMemoire } from "../../memory";
import { outilsMemoire } from "../../memory/mcp";
import {
  creerServeurEnProcessus,
  enregistrerFamillesEnProcessus,
  oublierServeurEnProcessus,
  serveurEnProcessus,
  serviceEnProcessus,
} from "./en-processus";
import { familleChart } from "./famille-chart";
import { outilsSkill } from "./famille-skill";
import { dependancesTodo } from "../todo";
import { outilsTodo } from "../todo/mcp";

export interface DependancesMcp {
  readonly base: Base;
}

/** Délai de l'essai d'un serveur (« Tester »), réglable par les tests. */
export const reglagesMcp = { delaiEssaiMs: 20_000 };

export { STDIO_REFUSE };

/** `os.path.join(a, b)` pour un nom sans `/`. */
function joindre(a: string, b: string): string {
  return a.endsWith("/") ? a + b : `${a}/${b}`;
}

/** `Path.exists()` : liens suivis, toute erreur = absent. */
function existe(chemin: string): boolean {
  try {
    statSync(chemin);
    return true;
  } catch (e) {
    if (!isErrno(e, "ENOENT") && !isErrno(e, "ENOTDIR")) warnThrottled("[mcp] path check failed", e);
    return false;
  }
}

/** `_path_inside` sur deux chemins déjà résolus : la racine elle-même ou dessous. */
function dedans(cible: string, racine: string): boolean {
  return cible === racine || cible.startsWith(racine === "/" ? "/" : `${racine}/`);
}

/** `str(OSError)` d'une erreur du système de fichiers, sinon son message (`str(e)`). */
function messageDe(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^E[A-Z]+$/u.test(code))
    return messageErreurOs(e, String((e as { path?: unknown }).path ?? ""));
  return e instanceof Error ? e.message : String(e);
}

function supprimerDossier(req: FastifyRequest): Dict {
  const { name } = entrees(req, { path: { name: py.str() } }).path;
  if (!name || ["..", "/", "\\", "\0"].some((c) => name.includes(c)))
    throw new HttpError(400, "Nom invalide");
  const racine = realpathPy(config.MCP_SERVERS_DIR);
  const cible = realpathPy(joindre(config.MCP_SERVERS_DIR, name));
  if (!dedans(cible, racine) || cible === racine) throw new HttpError(400, "Nom invalide");
  if (!existe(cible)) throw new HttpError(404, "Serveur introuvable");
  if (!statSync(cible).isDirectory())
    throw new HttpError(500, `Erreur suppression: [Errno 20] Not a directory: PosixPath(${reprPy(cible)})`);
  try {
    rmSync(cible, { recursive: true });
  } catch (e) {
    throw new HttpError(500, `Erreur suppression: ${messageDe(e)}`);
  }
  return { ok: true };
}

// ── Catalogue : catégories et serveurs du manifeste ─────────────────────────

function categories(req: FastifyRequest): Dict {
  utilisateur(req);
  const out = getCategories().map((c) => {
    const d: Dict = {};
    for (const [k, v] of Object.entries(c)) if (k !== "tools") d[k] = v;
    d["tools"] = c.tools.map((n) => toolInfo(n));
    return d;
  });
  return { ok: true, categories: out };
}

function serveursDuManifeste(req: FastifyRequest): Dict {
  utilisateur(req);
  const servers = chargerManifeste()
    .externals()
    .map((e) => ({
      name: e.name,
      description: e.description,
      type: e.type,
      default_on: e.default_on_self,
    }));
  return { ok: true, servers };
}

// ── Bibliothèque partagée ────────────────────────────────────────────────────

async function estAdmin(dep: DependancesMcp, uid: number): Promise<boolean> {
  return (await ligneUtilisateur(dep.base, uid))?.is_admin === 1;
}

/** `_shared_payload` : corps validé et normalisé ; stdio refusé dès l'écriture (le core ne lance plus de commande, E22). */
export function champsPartage(data: Dict): ChampsPartage {
  const texte = (cle: string, defaut = ""): string => {
    const v = Object.hasOwn(data, cle) ? data[cle] : null;
    return strPy(veritePy(v) ? v : defaut);
  };
  const name = safeSlice(texte("name").trim(), 0, 120);
  const type = texte("type", "sse").trim().toLowerCase();
  if (!(SERVER_TYPES as readonly string[]).includes(type))
    throw new HttpError(400, "type doit être 'sse' ou 'http'");
  if (type === "stdio") throw new HttpError(400, STDIO_REFUSE);
  const url = safeSlice(texte("url").trim(), 0, 2000);
  const command = safeSlice(texte("command").trim(), 0, 2000);
  if ((HTTP_TYPES as readonly string[]).includes(type) && !url)
    throw new HttpError(400, "URL requise pour un serveur SSE/HTTP");
  const mode = texte("auth_mode").trim().toLowerCase();
  if (!(AUTH_MODES as readonly string[]).includes(mode))
    throw new HttpError(400, "auth_mode doit être '', 'basic', 'bearer', 'raw' ou 'header'");
  let authUser = safeSlice(texte("auth_user").trim(), 0, 200);
  if (mode === "header") {
    authUser = authUser || DEFAULT_HEADER_NAME;
    if (!headerNameOk(authUser)) throw new HttpError(400, `Nom d'en-tête invalide : ${authUser}`);
  }
  let headers: unknown[];
  let env: unknown[];
  try {
    headers = sanitizePairs(getPy(data, "headers"), "headers", true);
    env = sanitizePairs(getPy(data, "env"), "env", true);
  } catch (e) {
    if (e instanceof InvalidPair)
      throw new HttpError(400, `Nom refusé (réservé ou mal formé) : ${e.message}`);
    throw e;
  }
  return {
    name,
    type,
    url,
    command,
    auth_mode: mode,
    auth_user: authUser,
    auth_secret: texte("auth_secret"),
    headers,
    env,
    enabled: veritePy(Object.hasOwn(data, "enabled") ? data["enabled"] : true),
  };
}

function corpsObjet(req: FastifyRequest): Dict {
  const data = corpsJson(req);
  if (!estDict(data)) throw new HttpError(400, "Le payload doit être un objet JSON.");
  return data;
}

async function listerPartages(dep: DependancesMcp, req: FastifyRequest): Promise<Dict> {
  const admin = await estAdmin(dep, utilisateur(req));
  return { ok: true, servers: await listShared(dep.base, { admin }), can_publish: admin };
}

/** Qui écrit, pour le journal de sécurité des secrets d'instance. */
function acteurDe(req: FastifyRequest): ActeurMcp {
  return {
    userId: req.utilisateur?.id ?? null,
    username: req.utilisateur?.username ?? null,
    ip: ipDeRequete(req),
  };
}

/** Refus du coffre ou ancienne clé Fernet absente, en erreur HTTP ; le reste remonte. */
function refusEcriture(e: unknown): unknown {
  return refusMcpEnHttp(e) ?? e;
}

async function publier(dep: DependancesMcp, req: FastifyRequest): Promise<Dict> {
  const p = champsPartage(corpsObjet(req));
  if (!p.name) throw new HttpError(400, "Nom requis");
  let id: number;
  try {
    id = await createShared(dep.base, p, acteurDe(req));
  } catch (e) {
    throw refusEcriture(e);
  }
  await invaliderMcp({ type: "partage", avant: null });
  return { ok: true, server: await getShared(dep.base, id, { admin: true }) };
}

function idPartage(req: FastifyRequest): number {
  const { server_id } = entrees(req, { path: { server_id: py.str() } }).path;
  const rid = sharedId(server_id);
  if (rid === null) throw new HttpError(400, "Identifiant invalide");
  return rid;
}

async function modifierPartage(dep: DependancesMcp, req: FastifyRequest): Promise<Dict> {
  const rid = idPartage(req);
  const p = champsPartage(corpsObjet(req));
  if (!p.name) throw new HttpError(400, "Nom requis");
  const avant = await resolveConfig(dep.base, rid);
  let ok: boolean;
  try {
    ok = await updateShared(dep.base, rid, p, acteurDe(req));
  } catch (e) {
    throw refusEcriture(e);
  }
  if (!ok) throw new HttpError(404, "Serveur introuvable");
  await invaliderMcp({ type: "partage", avant });
  return { ok: true, server: await getShared(dep.base, rid, { admin: true }) };
}

async function retirerPartage(dep: DependancesMcp, req: FastifyRequest): Promise<Dict> {
  const rid = idPartage(req);
  const avant = await resolveConfig(dep.base, rid);
  let ok: boolean;
  try {
    ok = await deleteShared(dep.base, rid, acteurDe(req));
  } catch (e) {
    throw refusEcriture(e);
  }
  if (!ok) throw new HttpError(404, "Serveur introuvable");
  await invaliderMcp({ type: "partage", avant });
  return { ok: true };
}

// ── Bouton « Tester » ────────────────────────────────────────────────────────

/** L'enveloppe « MCP HTTP <url> — … » du client masque la cause que `friendly_mcp_error` lisait en Python. */
function causeDeConnexion(e: unknown): unknown {
  return e instanceof Error && e.message.startsWith("MCP HTTP ") && e.cause !== undefined ? e.cause : e;
}

/** `_probe_mcp` : connexion jetable hors pool, liste des outils, 20 s au plus ; jamais d'exception. */
export async function sonderMcp(cfg: ConfigMcp): Promise<Dict> {
  let client: ClientMcp | null;
  try {
    client = resoudreClientMcp(cfg);
  } catch (e) {
    return { ok: false, error: friendlyMcpError(e) };
  }
  if (client === null) return { ok: false, error: "Configuration incomplète (type ou URL/commande)." };
  const borne = signalBorne(undefined, reglagesMcp.delaiEssaiMs);
  const debut = performance.now();
  try {
    await course(client.connecter(borne.signal), borne.signal);
    const outils = await course(client.listerOutils(borne.signal), borne.signal);
    return {
      ok: true,
      tools: outils.map((t) => (typeof t["name"] === "string" ? t["name"] : "?")),
      ms: arrondiPy(performance.now() - debut, 0),
    };
  } catch (e) {
    if (borne.signal.reason === borne.delai)
      return { ok: false, error: "Délai dépassé (20 s) : serveur injoignable ?" };
    return { ok: false, error: friendlyMcpError(causeDeConnexion(e)) };
  } finally {
    borne.liberer();
    await bestEffort("[mcp] connection test client close failed", () => client.fermer());
  }
}

/** `headers` / `env` : liste de paires attendue ; un objet, un nombre ou `true` faisait lever le Python (500), le TS répond 400. */
function verifierPaires(data: Dict): void {
  for (const champ of ["headers", "env"]) {
    const v = getPy(data, champ);
    if (veritePy(v) && !Array.isArray(v) && typeof v !== "string")
      throw new HttpError(400, `Le champ « ${champ} » doit être une liste de paires {name, value}.`);
  }
}

/** Cible d'un serveur (type normalisé, adresse ou commande) : le bouton « Tester » ne joint jamais les secrets enregistrés d'un serveur à une autre cible. */
function cibleServeur(s: Dict): string {
  const brut = strPy(veritePy(getPy(s, "type")) ? getPy(s, "type") : "sse")
    .trim()
    .toLowerCase();
  const type = (SERVER_TYPES as readonly string[]).includes(brut) ? brut : "sse";
  const lieu = getPy(s, type === "stdio" ? "command" : "url");
  return `${type}\u0000${safeSlice(strPy(veritePy(lieu) ? lieu : ""), 0, 2000)}`;
}

async function tester(dep: DependancesMcp, req: FastifyRequest): Promise<Dict> {
  const uid = utilisateur(req);
  const data = corpsObjet(req);
  const rid = sharedId(getPy(data, "id"));
  const partage = rid !== null || veritePy(getPy(data, "shared"));
  let ancien: Dict | null;
  let etat: EtatSecrets = etatSansSecret();
  let brouillon: Dict;
  let admin: boolean;
  let url: unknown = null;
  if (partage) {
    if (!(await estAdmin(dep, uid))) throw new HttpError(403, "Admin required");
    admin = true;
    verifierPaires(data);
    const p = champsPartage(data);
    url = p.url;
    ancien = rid !== null ? await rawShared(dep.base, rid) : null;
    if (ancien !== null && cibleServeur(ancien) !== cibleServeur({ type: p.type, url: p.url })) ancien = null;
    if (ancien !== null) etat = await secretsPartage(dep.base, ancien);
    brouillon = { ...p, id: "t" };
  } else {
    const reglages = await readUserSettings(dep.base, uid);
    const sid = strPy(veritePy(getPy(data, "id")) ? getPy(data, "id") : "");
    const liste = reglages.mcp_servers;
    ancien = null;
    for (const s of Array.isArray(liste) ? liste : []) {
      if (estDict(s) && strPy(getPy(s, "id")) === sid) {
        ancien = s;
        break;
      }
    }
    brouillon = { ...data, id: "t" };
    if (ancien !== null && cibleServeur(ancien) !== cibleServeur(brouillon)) ancien = null;
    if (ancien !== null) {
      const parsed = readStoredServer(ancien);
      etat =
        parsed === null
          ? { valeur: { auth: "", headers: [], env: [] }, erreur: "undecryptable" }
          : await secretsPerso(dep.base, uid, parsed);
    }
    admin = await estAdmin(dep, uid);
    const type = strPy(veritePy(getPy(brouillon, "type")) ? getPy(brouillon, "type") : "")
      .trim()
      .toLowerCase();
    if (type === "stdio") throw new HttpError(400, STDIO_REFUSE);
    verifierPaires(data);
  }
  const anciens = readStoredServers(
    ancien !== null && Object.keys(ancien).length > 0 ? [{ ...ancien, id: "t" }] : [],
  );
  let fusion: Awaited<ReturnType<typeof mergePersonalMcp>>;
  try {
    fusion = await mergePersonalMcp(anciens, [brouillon], {
      confiance: admin,
      secrets: new Map([["t", etat]]),
    });
  } catch (e) {
    if (e instanceof StdioRefused) throw new HttpError(400, e.message);
    if (e instanceof UrlNotAllowed) throw new HttpError(403, e.message);
    throw e;
  }
  const premier = fusion[0];
  if (premier === undefined) throw new HttpError(400, "Configuration vide");
  if (premier.valeur === null)
    return {
      ok: false,
      error:
        "Secret enregistré inutilisable (illisible, retiré du coffre ou clé indisponible) : ressaisissez-le.",
    };
  const stored = readStoredServer(premier.entree);
  const resultat = await sonderMcp(
    stored === null ? {} : await personalToConfig(stored, { confiance: admin, secrets: premier.valeur }),
  );
  if (partage && typeof resultat["error"] === "string")
    resultat["error"] = masquerAdresse(resultat["error"], url);
  return resultat;
}

export function creerFamilleMcp(dep: DependancesMcp): Famille {
  const route = (
    methode: "GET" | "POST" | "PUT" | "DELETE",
    chemin: string,
    acces: "session" | "admin",
    traiter: (req: FastifyRequest) => unknown,
  ) => ({ methode, chemin, processus: ["main"] as const, acces, traiter });
  return {
    nom: "mcp",
    routes: [
      route("DELETE", "/api/mcp/custom-servers/:name", "admin", (req) => supprimerDossier(req)),
      route("GET", "/api/mcp/categories", "session", (req) => categories(req)),
      route("GET", "/api/mcp/manifest-servers", "session", (req) => serveursDuManifeste(req)),
      route("GET", "/api/mcp/shared-servers", "session", (req) => listerPartages(dep, req)),
      route("POST", "/api/mcp/shared-servers", "admin", (req) => publier(dep, req)),
      route("PUT", "/api/mcp/shared-servers/:server_id", "admin", (req) => modifierPartage(dep, req)),
      route("DELETE", "/api/mcp/shared-servers/:server_id", "admin", (req) => retirerPartage(dep, req)),
      route("POST", "/api/mcp/test", "session", (req) => tester(dep, req)),
    ],
  };
}

/** Pré-chauffage des outils MCP au démarrage de main seul, en arrière-plan (`prewarm_mcp_pool`) ; `MCP_PREWARM=0` le coupe. */
export function brancherPrechauffageMcp(
  mode: ModeApp,
  cycle: CycleDeVie,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (mode !== "main" || ["0", "false", "no", ""].includes((env["MCP_PREWARM"] ?? "1").trim().toLowerCase()))
    return;
  cycle.auDemarrage(
    "pré-chauffage des outils MCP",
    async () => {
      try {
        await prechaufferOutilsMcp({ signal: cycle.signalArret });
      } catch (e) {
        if (!cycle.signalArret.aborted) throw e;
      }
    },
    { modes: ["main"], arrierePlan: true },
  );
}

export const module: CoreModule = {
  name: "mcp",
  wire: {
    auth: () => {
      brancherGardeUrl((url, schemas) => blockRemoteUrlReason(url, { allowSchemes: schemas }));
      brancherCoffreMcpDuCore();
    },
    scheduler: (ctx) => brancherPrechauffageMcp(ctx.mode, ctx.cycle),
  },
  routes: (ctx) => creerFamilleMcp({ base: ctx.base }),
};

/** Familles du compte portées en TS (chart, memory, skill, todo) : enregistrées sur le serveur MCP en processus, qui sert les entrées `inprocess` du manifeste (défaut) ; une entrée à URL est servie par ce serveur distant. */
export function brancherFamillesDuCompte(base: Base): void {
  const comptes = { idUtilisateur: (nom: string) => comptesMemoire().idUtilisateur(nom) };
  enregistrerFamillesEnProcessus([
    familleChart(),
    ["memory", outilsMemoire({ base, comptes })],
    ["skill", outilsSkill()],
    ["todo", outilsTodo(dependancesTodo(base, comptes))],
  ]);
}

/** In-process MCP server of the account tools, created once and closed at stop; main only. */
export const inProcess: CoreModule = {
  name: "mcp-in-process",
  modes: ["main"],
  wire: {
    jobs: (ctx) => {
      if (serveurEnProcessus() !== null) return;
      creerServeurEnProcessus();
      brancherFamillesDuCompte(ctx.base);
      ctx.cycle.alArret("serveur MCP en processus", async () => {
        await serviceEnProcessus()?.fermer();
        oublierServeurEnProcessus();
      });
    },
  },
};
