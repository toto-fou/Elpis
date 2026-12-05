// SPDX-License-Identifier: MIT
/** apps/core/src/git/routes.ts — `/api/git/connectors*` : comptes git du compte et leur portée (tout l'hôte, une organisation ou un dépôt), jeton en écriture seule dans le coffre « Secrets », test et dépôts côté serveur sous garde SSRF (shared_infra/git/routes.py). */
import { HttpError, urlsplit, safeSlice, copieDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  schemaCorpsAnalyseUrlGit,
  schemaCorpsConnecteurGit,
  schemaCorpsMajConnecteurGit,
} from "@elpis/contracts";
import type { CodeErreurSecret } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import type { auditEvent } from "@elpis/security";
import type { Resolveur } from "@elpis/security";
import { cleServeurGit } from "@elpis/sandbox/shared";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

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
import { intParam, parseBody, parseParams } from "@elpis/http";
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

/** `_clean`: absent or `null` is "", blanks trimmed, at most `n` code points. */
function nettoyer(s: string | null | undefined, n = MAX): string {
  return safeSlice((s ?? "").trim(), 0, n);
}

function cid(req: FastifyRequest): number {
  return parseParams(req, { path: { cid: intParam() } }).path.cid;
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
    const s = (urlsplit(url).scheme || "").toLowerCase();
    return s === "http" ? s : "https";
  } catch (e) {
    if (e instanceof RangeError) return "https";
    throw e;
  }
}

function poserSiAbsent(d: Dict, cle: string, valeur: unknown): void {
  if (!Object.hasOwn(d, cle)) d[cle] = valeur;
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
function porteeSaisie(brut: string | null | undefined): string {
  if (brut === null || brut === undefined) return "";
  const chemin = brut.length <= 300 ? cheminDepot(brut) : null;
  if (chemin === null)
    throw new HttpError(400, "Portée invalide : une organisation ou organisation/dépôt, sans espace.");
  return chemin;
}

/** The two spellings of a repository in a provider's list: its clone address, else its full name (an item that is no object, or a field that is no text, is absent). */
const repoRefSchema = z.object({ clone_url: z.unknown().optional(), full_name: z.unknown().optional() });

/** Le chemin d'un dépôt d'une liste du fournisseur : par son adresse de clonage, à défaut son nom complet ; `null` sans l'un ni l'autre. */
function repoPath(d: unknown): string | null {
  const ref = repoRefSchema.safeParse(d);
  if (!ref.success) return null;
  const { clone_url: url, full_name: nom } = ref.data;
  return (
    (typeof url === "string" ? cheminDeLUrl(url) : null) ??
    (typeof nom === "string" ? cheminDepot(nom) || null : null)
  );
}

/** Dépôts d'une liste que la portée du compte couvre (par l'adresse de clonage, à défaut le nom complet), comparés selon son type. */
function depotsCouverts(depots: unknown, l: LigneConnecteur): unknown {
  const chemin = l.path ?? "";
  if (!chemin || !Array.isArray(depots)) return depots;
  return depots.filter((d) => {
    const lu = repoPath(d);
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
    const lu = repoPath(d);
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
        const data = parseBody(req, schemaCorpsAnalyseUrlGit);
        const url = nettoyer(data.url, 500);
        if (!url) return { ok: false };
        const info = detectProvider(url);
        const host = (info?.host || normalizeHost(url) || "").toLowerCase();
        if (!host) return { ok: false };
        const scheme = schemaHttp(url);
        const detecte = defaultProviderType(info?.provider ?? "");
        const type = nettoyer(data.provider_type) || detecte;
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
        const data = parseBody(req, schemaCorpsConnecteurGit);
        const type = nettoyer(data.provider_type);
        const host = normalizeHost(nettoyer(data.host, 400));
        const token = data.token.trim();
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
              path: porteeSaisie(data.path),
              apiBase: nettoyer(data.api_base, 400),
              label: nettoyer(data.label),
              username: nettoyer(data.username),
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
        const data = parseBody(req, schemaCorpsMajConnecteurGit);
        const champs: ChampsConnecteur = {};
        for (const k of CHAMPS_MODIFIABLES) {
          if (data[k] === undefined) continue;
          const v = nettoyer(data[k], k === "api_base" ? 400 : MAX);
          champs[k] = k === "host" ? normalizeHost(v) : v;
        }
        if (champs.provider_type && !PROVIDER_TYPES.includes(champs.provider_type))
          throw new HttpError(400, "provider_type invalide");
        if (champs.host) await exigerServeurPermis(base, uid, champs.host);
        if (data.path !== undefined && data.path !== null) champs.path = porteeSaisie(data.path);
        const token = (data.token ?? "").trim();
        if (token) champs.token = token;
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
      route("GET", "/api/git/connectors/:cid/repos", async (req) => {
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
        res["repos"] = depotsCouverts(res["repos"], ligne);
        const serveurs = await serveursDuProfil(base, uid);
        if (serveurs !== null) res["repos"] = depotsPermis(res["repos"], ligne, serveurs);
        const depots = res["repos"];
        auditer(req, uid, "git.connector.list_repos", {
          connector_id: id,
          ok: res["ok"] === true,
          count: Array.isArray(depots) ? depots.length : 0,
        });
        return res;
      }),
      route("POST", "/api/git/connectors/:cid/test", async (req) => {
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
        if (res["ok"] !== true) {
          const h = indice(res, apiBase);
          if (h !== null) res["hint"] = h;
        }
        auditer(req, uid, "git.connector.test", {
          connector_id: id,
          ok: res["ok"] === true,
          status: Object.hasOwn(res, "status") ? res["status"] : null,
        });
        return res;
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "git",
  routes: (ctx) => creerFamilleGit({ base: ctx.base }),
};
