// SPDX-License-Identifier: MIT
/** apps/core/src/git/routes.ts — `/api/git/connectors*` : comptes git du compte et leur portée (tout l'hôte, une organisation ou un dépôt), jeton en écriture seule dans le coffre « Secrets », test et dépôts côté serveur sous garde SSRF (shared_infra/git/routes.py). */
import {
  copieDict,
  getPy,
  HttpError,
  inPy,
  lowerPy,
  poserCle,
  prefixePy,
  stripPy,
  strPy,
  urlsplit,
  veritePy,
  ErreurPython,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { CodeErreurSecret } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import type { auditEvent } from "@elpis/security";
import type { Resolveur } from "@elpis/security";
import { cleServeurGit } from "@elpis/fichiers/shared";
import type { FastifyRequest } from "fastify";

import { textePy } from "../accounts/aides";
import {
  cheminDeLUrl,
  cheminPourType,
  contexteUtilisateur,
  createConnector,
  deleteConnector,
  getConnector,
  jetonDuConnecteur,
  listConnectors,
  PorteePrise,
  PROVIDER_TYPES,
  updateConnector,
} from "./connecteurs";
import type { ChampsConnecteur, ContexteGit, LigneConnecteur } from "./connecteurs";
import { defaultProviderType, detectProvider, normalizeHost } from "./detection";
import { getProvider } from "./fournisseurs";
import { gardeGit } from "./garde";
import { serveurPermis, serveursDuProfil } from "./regle";
import type { Fournisseur, Http } from "./fournisseurs";
import { httpJson } from "./http";
import type { OptionsHttp } from "./http";
import { auditerRequete, ipDeRequete } from "../audit-log/auditer";
import type { Famille } from "../routes";
import { refusDeCle } from "../secrets/erreurs";
import { cheminCouvre, cheminDepot } from "../secrets/portee";
import { utilisateur } from "../accounts/routes";
import { corpsJsonValeurs, entrees, py, reponseJsonPy } from "@elpis/http";
import type { CoreModule } from "../core-module";

const MAX = 200;
const CHAMPS_MODIFIABLES = ["provider_type", "host", "api_base", "label", "username"] as const;

export interface DependancesGit {
  readonly base: Base;
  /** Client JSON des API git (défaut : `httpJson`). */
  readonly http?: (url: string, options: OptionsHttp) => Promise<Dict>;
  /** Résolution DNS de la garde SSRF (défaut : système). */
  readonly resoudre?: Resolveur;
  readonly auditer?: typeof auditEvent;
}

/** `_clean` : `str(s)` (None = ""), blancs retirés, `n` points de code au plus. */
function nettoyer(s: unknown, n = MAX): string {
  return prefixePy(stripPy(s === null || s === undefined ? "" : strPy(s)), n);
}

function cid(req: FastifyRequest): number {
  return entrees(req, { path: { cid: py.int() } }).path.cid;
}

/** Garde SSRF commune au test et aux dépôts : seul l'hôte ENREGISTRÉ sort du réseau public, jamais vers la boucle ni le lien local ; non résolu, refusé avant toute requête. */
async function preparer(
  dep: DependancesGit,
  ligne: LigneConnecteur,
): Promise<{ prov: Fournisseur; apiBase: string; motif: string | null; http: Http }> {
  const prov = getProvider(ligne.provider_type);
  const apiBase = prov.apiBase(ligne.host, ligne.api_base || "");
  const resolution = dep.resoudre ? { resoudre: dep.resoudre } : {};
  const options = { ssrfAllowHosts: [ligne.host], ssrfAllowSchemes: ["https"], ...resolution };
  const motif = apiBase
    ? (await gardeGit(apiBase, { allowSchemes: ["https"], allowHosts: [ligne.host], ...resolution })).motif
    : null;
  const client = dep.http ?? httpJson;
  return { prov, apiBase, motif, http: (url, o) => client(url, { ...options, headers: o.headers }) };
}

/** Schéma `http` ou `https` de l'URL collée, `https` à défaut ou si `urlsplit` lève. */
function schemaHttp(url: string): string {
  try {
    const s = lowerPy(urlsplit(url).scheme || "");
    return s === "http" ? s : "https";
  } catch (e) {
    if (e instanceof RangeError || e instanceof ErreurPython) return "https";
    throw e;
  }
}

function poserSiAbsent(d: Dict, cle: string, valeur: unknown): void {
  if (!Object.hasOwn(d, cle)) poserCle(d, cle, valeur);
}

/** Refus du coffre rendus en français sur la page Comptes Git ; les autres codes gardent leur statut et leur message. */
const REFUS_COFFRE: Readonly<Partial<Record<CodeErreurSecret, readonly [number, string]>>> = {
  secret_key_unavailable: [
    503,
    "Clé du coffre indisponible sur ce serveur : jeton non enregistré (./elpis doctor).",
  ],
  secret_undecryptable: [409, "Jeton illisible avec la clé actuelle du coffre : saisissez-le à nouveau."],
  secret_value_invalid: [400, "Jeton invalide : 16 384 caractères au plus."],
  secret_scope_invalid: [400, "Hôte ou portée invalide pour un compte Git."],
  secret_value_required: [400, "Ressaisissez le jeton pour élargir la portée du compte."],
  secret_limit: [409, "Trop de secrets pour ce compte : supprimez-en dans Paramètres › Secrets."],
};

/** Portée saisie (`organisation` ou `organisation/dépôt`, absente ou vide : tout l'hôte), mise en forme, jamais tronquée ; illisible ou trop longue : 400. */
function porteeSaisie(brut: unknown): string {
  if (brut === null || brut === undefined) return "";
  const chemin = typeof brut === "string" && brut.length <= 300 ? cheminDepot(brut) : null;
  if (chemin === null)
    throw new HttpError(400, "Portée invalide : une organisation ou organisation/dépôt, sans espace.");
  return chemin;
}

/** Dépôts d'une liste que la portée du compte couvre (par l'adresse de clonage, à défaut le nom complet), comparés selon son type. */
function depotsCouverts(depots: unknown, l: LigneConnecteur): unknown {
  const chemin = l.path ?? "";
  if (!chemin || !Array.isArray(depots)) return depots;
  return depots.filter((d) => {
    const url = getPy(d, "clone_url");
    const nom = getPy(d, "full_name");
    const lu =
      (typeof url === "string" ? cheminDeLUrl(url) : null) ??
      (typeof nom === "string" ? cheminDepot(nom) || null : null);
    return cheminCouvre(chemin, lu === null ? null : cheminPourType(lu, l.provider_type));
  });
}

/** Compte Git refusé sur un serveur que la règle du profil n'autorise pas (le relais n'y irait pas). */
async function exigerServeurPermis(base: Base, uid: number, hote: string): Promise<void> {
  if (!(await serveurPermis(base, uid, hote)))
    throw new HttpError(
      403,
      "Ce serveur Git n'est pas autorisé pour votre compte. Demandez à votre administrateur.",
    );
}

/** Dépôts d'une liste que les serveurs choisis couvrent pour l'hôte du compte (chemin parent ou égal, avec sa casse). */
function depotsPermis(
  depots: unknown,
  l: LigneConnecteur,
  serveurs: readonly { host: string; path: string }[],
): unknown {
  const portees = serveurs.filter((s) => cleServeurGit(s.host) === cleServeurGit(l.host)).map((s) => s.path);
  if (!Array.isArray(depots)) return depots;
  return depots.filter((d) => {
    const url = getPy(d, "clone_url");
    const nom = getPy(d, "full_name");
    const lu =
      (typeof url === "string" ? cheminDeLUrl(url) : null) ??
      (typeof nom === "string" ? cheminDepot(nom) || null : null);
    return portees.some((p) => cheminCouvre(p, lu));
  });
}

/** Écriture dans le coffre ; un refus du coffre ou une portée déjà prise devient une `HttpError` lisible par l'interface. */
async function avecCoffre<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof PorteePrise)
      throw new HttpError(
        409,
        `Un autre compte s'applique déjà à ${e.chemin ? `${e.hote}/${e.chemin}` : `tout ${e.hote}`}.`,
      );
    const r = refusDeCle(e);
    if (r === null) throw e;
    const [statut, message] = REFUS_COFFRE[r.code] ?? [r.statut, r.message];
    throw new HttpError(statut, message);
  }
}

function indice(res: Dict, apiBase: string): string | null {
  const st = Object.hasOwn(res, "status") ? res["status"] : null;
  if (st === 401 || st === 403)
    return "401/403 : identifiants refusés par l'API. Pour GitLab/GitHub un Personal Access Token est OBLIGATOIRE (le mot de passe ne marche pas pour l'API). Pour Gitea, vérifie le login/mot de passe, ou utilise un token si 2FA.";
  if (st === 0 || st === null || st === undefined || st === false)
    return `Pas de réponse de ${apiBase} : host/scheme/port erronés (Gitea en HTTP ? api_base doit être http://host:port/api/v1) ou service injoignable depuis l'app.`;
  if (st === 404) return "404 : api_base probablement faux (vérifie le chemin /api/v1, /api/v4…).";
  return null;
}

export function creerFamilleGit(dep: DependancesGit): Famille {
  const base = dep.base;
  const auditer = (req: FastifyRequest, uid: number, action: string, details: Dict): void =>
    dep.auditer
      ? dep.auditer({
          userId: uid,
          username: req.utilisateur?.username ?? null,
          action,
          details,
          ip: ipDeRequete(req),
        })
      : auditerRequete(req, action, details, { userId: uid });
  const acteur = (req: FastifyRequest, uid: number): ContexteGit["acteur"] => ({
    userId: uid,
    username: req.utilisateur?.username ?? null,
    ip: ipDeRequete(req),
  });
  const route = (
    methode: "GET" | "POST" | "PUT" | "DELETE",
    chemin: string,
    traiter: Famille["routes"][number]["traiter"],
  ) => ({
    methode,
    chemin,
    processus: ["main"] as const,
    acces: "session" as const,
    traiter,
  });
  return {
    nom: "git",
    routes: [
      route("GET", "/api/git/connectors", async (req) => {
        const uid = utilisateur(req);
        return { connectors: await listConnectors(base, uid), provider_types: [...PROVIDER_TYPES] };
      }),
      route("POST", "/api/git/connectors/parse", (req) => {
        utilisateur(req);
        const data = corpsJsonValeurs(req);
        const url = nettoyer(getPy(data, "url"), 500);
        if (!url) return { ok: false };
        const info = detectProvider(url);
        const host = lowerPy(info?.host || normalizeHost(url) || "");
        if (!host) return { ok: false };
        const scheme = schemaHttp(url);
        const detecte = defaultProviderType(info?.provider ?? "");
        const type = nettoyer(getPy(data, "provider_type")) || detecte;
        let apiBase = getProvider(type).apiBase(host, "");
        if (scheme === "http" && apiBase && apiBase.includes(`://${host}`))
          apiBase = apiBase.replace("https://", "http://");
        return {
          ok: true,
          host,
          path: cheminPourType(cheminDeLUrl(url) ?? "", type),
          detected_provider_type: detecte,
          api_base: apiBase,
          scheme,
        };
      }),
      route("POST", "/api/git/connectors", async (req) => {
        const uid = utilisateur(req);
        const data = corpsJsonValeurs(req);
        const type = nettoyer(getPy(data, "provider_type"));
        const host = normalizeHost(nettoyer(getPy(data, "host"), 400));
        const token = stripPy(textePy(getPy(data, "token")));
        if (!PROVIDER_TYPES.includes(type))
          throw new HttpError(
            400,
            `provider_type invalide (un de [${PROVIDER_TYPES.map((t) => `'${t}'`).join(", ")}])`,
          );
        if (!host) throw new HttpError(400, "host requis (ex. github.com, gitlab.acme.internal)");
        if (!token) throw new HttpError(400, "token requis");
        await exigerServeurPermis(base, uid, host);
        const id = await avecCoffre(() =>
          createConnector(
            base,
            uid,
            type,
            host,
            {
              token,
              path: porteeSaisie(getPy(data, "path")),
              apiBase: nettoyer(getPy(data, "api_base"), 400),
              label: nettoyer(getPy(data, "label")),
              username: nettoyer(getPy(data, "username")),
            },
            acteur(req, uid),
          ),
        );
        auditer(req, uid, "git.connector.create", { connector_id: id, provider_type: type, host });
        return { ok: true, id };
      }),
      route("PUT", "/api/git/connectors/:cid", async (req) => {
        const uid = utilisateur(req);
        const id = cid(req);
        const data = corpsJsonValeurs(req);
        const champs: ChampsConnecteur = {};
        for (const k of CHAMPS_MODIFIABLES) {
          if (!inPy(k, data)) continue;
          const v = nettoyer(getPy(data, k), k === "api_base" ? 400 : MAX);
          champs[k] = k === "host" ? normalizeHost(v) : v;
        }
        if (champs.provider_type && !PROVIDER_TYPES.includes(champs.provider_type))
          throw new HttpError(400, "provider_type invalide");
        if (champs.host) await exigerServeurPermis(base, uid, champs.host);
        if (inPy("path", data) && getPy(data, "path") !== null)
          champs.path = porteeSaisie(getPy(data, "path"));
        if (inPy("token", data) && stripPy(textePy(getPy(data, "token"))))
          champs.token = stripPy(getPy(data, "token") as string);
        if (!(await avecCoffre(() => updateConnector(base, uid, id, champs, acteur(req, uid)))))
          throw new HttpError(404, "Compte introuvable ou rien à modifier");
        auditer(req, uid, "git.connector.update", { connector_id: id });
        return { ok: true };
      }),
      route("DELETE", "/api/git/connectors/:cid", async (req) => {
        const uid = utilisateur(req);
        const id = cid(req);
        if (!(await avecCoffre(() => deleteConnector(base, uid, id, acteur(req, uid)))))
          throw new HttpError(404, "Compte introuvable");
        auditer(req, uid, "git.connector.delete", { connector_id: id });
        return { ok: true };
      }),
      route("GET", "/api/git/connectors/:cid/repos", async (req, rep) => {
        const uid = utilisateur(req);
        const id = cid(req);
        const ligne = await getConnector(base, uid, id);
        if (!ligne) throw new HttpError(404, "Compte introuvable");
        const { prov, apiBase, motif, http } = await preparer(dep, ligne);
        if (!apiBase) return { ok: false, error: "no_api", repos: [] };
        if (motif) return { ok: false, error: `blocked: ${motif}`, repos: [] };
        const jeton = await jetonDuConnecteur(base, ligne, contexteUtilisateur(acteur(req, uid)));
        const res = copieDict(await prov.listRepos(http, apiBase, jeton, ligne.username || ""));
        poserSiAbsent(res, "host", ligne.host);
        poserSiAbsent(res, "repos", []);
        poserCle(res, "repos", depotsCouverts(res["repos"], ligne));
        const serveurs = await serveursDuProfil(base, uid);
        if (serveurs !== null) poserCle(res, "repos", depotsPermis(res["repos"], ligne, serveurs));
        const depots = res["repos"];
        auditer(req, uid, "git.connector.list_repos", {
          connector_id: id,
          ok: veritePy(res["ok"]),
          count: Array.isArray(depots)
            ? depots.length
            : veritePy(depots)
              ? Object.keys(depots as object).length
              : 0,
        });
        return reponseJsonPy(rep, res);
      }),
      route("POST", "/api/git/connectors/:cid/test", async (req, rep) => {
        const uid = utilisateur(req);
        const id = cid(req);
        const ligne = await getConnector(base, uid, id);
        if (!ligne) throw new HttpError(404, "Compte introuvable");
        const { prov, apiBase, motif, http } = await preparer(dep, ligne);
        if (!apiBase) return { ok: false, error: "no_api" };
        if (motif) return { ok: false, error: `blocked: ${motif}` };
        const jeton = await jetonDuConnecteur(base, ligne, contexteUtilisateur(acteur(req, uid)));
        const res = copieDict(await prov.testConnection(http, apiBase, jeton, ligne.username || ""));
        poserSiAbsent(res, "host", ligne.host);
        poserSiAbsent(res, "api_base", apiBase);
        if (!veritePy(res["ok"])) {
          const h = indice(res, apiBase);
          if (h !== null) poserCle(res, "hint", h);
        }
        auditer(req, uid, "git.connector.test", {
          connector_id: id,
          ok: veritePy(res["ok"]),
          status: Object.hasOwn(res, "status") ? res["status"] : null,
        });
        return reponseJsonPy(rep, res);
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "git",
  routes: (ctx) => creerFamilleGit({ base: ctx.base }),
};
