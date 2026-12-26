// SPDX-License-Identifier: MIT
/** apps/core/src/identity/oidc/essai.ts — OIDC steps of the "Check" button after the discovery: endpoints, announced algorithms, signing keys, client authentication, secret, warnings. */
import type { ServerMetadata } from "openid-client";

import { t } from "../../language";

import { etape, PHRASES_SORTANT } from "../etapes";
import type { EtapeEssai } from "../etapes";
import { hotePortHttps } from "../reglages";
import type { Fournisseur } from "../reglages";
import { classifyError } from "../outbound";
import { USERINFO_HORS_ORIGINE } from "./metadonnees";

const ALGOS_REFUSES = /^(none|HS(256|384|512))$/u;
const FAMILLE: Readonly<Record<string, string>> = { RS: "RSA", PS: "RSA", ES: "EC", Ed: "OKP" };
const RSA_BITS_MIN = 2048;
const COURBE: Readonly<Record<string, string>> = { ES256: "P-256", ES384: "P-384", ES512: "P-521" };

export interface ContexteEtapesOidc {
  readonly fetch: typeof globalThis.fetch;
  readonly secretEnregistre: (f: Fournisseur) => Promise<string | null>;
  /** Un secret est saisi dans le formulaire sans être enregistré (il n'est jamais envoyé au test). */
  readonly secretSaisi?: boolean;
}

/** Clé que la bibliothèque acceptera pour cet algorithme : type, courbe, taille RSA d'au moins 2048 bits, usage. */
function cleConvient(k: unknown, alg: string): boolean {
  if (k === null || typeof k !== "object") return false;
  const o = k as Record<string, unknown>;
  if (o["kty"] !== FAMILLE[alg.slice(0, 2)]) return false;
  if (o["use"] !== undefined && o["use"] !== "sig") return false;
  if (Array.isArray(o["key_ops"]) && !o["key_ops"].includes("verify")) return false;
  if (typeof o["alg"] === "string" && o["alg"] !== alg) return false;
  if (o["kty"] === "RSA") return typeof o["n"] === "string" && tailleRsaBits(o["n"]) >= RSA_BITS_MIN;
  return o["crv"] === (COURBE[alg] ?? "Ed25519");
}

/** Taille en bits d'un module RSA donné en base64url (zéros de tête exclus). */
function tailleRsaBits(n: string): number {
  const octets = Buffer.from(n, "base64url");
  let i = 0;
  while (i < octets.length && octets[i] === 0) i++;
  return i >= octets.length ? 0 : (octets.length - i) * 8 - Math.clz32(octets[i] as number) + 24;
}

const NOM_ALGO = /^[A-Za-z0-9_+-]{1,16}$/u;
const LISTE_MAX = 10;

/** Clé utilisable pour vérifier une signature (usage et opérations), ou `null`. */
function cleDeSignature(k: unknown): Record<string, unknown> | null {
  if (k === null || typeof k !== "object" || Array.isArray(k)) return null;
  const o = k as Record<string, unknown>;
  if (o["use"] !== undefined && o["use"] !== "sig") return null;
  if (Array.isArray(o["key_ops"]) && !o["key_ops"].includes("verify")) return null;
  return o;
}

/** Nom court venu du fournisseur, affiché seulement s'il a la forme d'un nom d'algorithme ou de type de clé. */
const nomSur = (v: unknown): string | null => (typeof v === "string" && NOM_ALGO.test(v) ? v : null);

/** Readable bounded list: "2 RS256, 1 RSA without algorithm". */
function compter(noms: readonly string[]): string {
  const n = new Map<string, number>();
  for (const x of noms) n.set(x, (n.get(x) ?? 0) + 1);
  const l = [...n].map(([x, k]) => `${k} ${x}`);
  return l.length > LISTE_MAX ? `${l.slice(0, LISTE_MAX).join(", ")}…` : l.join(", ");
}

/** Ce que le fournisseur annonce et publie : algorithmes de la découverte (hors signatures symétriques ou nulles), puis algorithme ou type de chaque clé de signature. */
function resumeCles(m: ServerMetadata, cles: readonly Record<string, unknown>[]): string {
  const annonces = (m.id_token_signing_alg_values_supported ?? []).flatMap((a) => {
    const x = nomSur(a);
    return x === null || ALGOS_REFUSES.test(x) ? [] : [x];
  });
  const publiees = cles.map((k) => {
    const alg = nomSur(k["alg"]);
    if (alg !== null) return alg;
    return t("server:sign_in_check.key_without_algorithm", {
      type: nomSur(k["kty"]) ?? t("server:sign_in_check.key"),
    });
  });
  const a = annonces.length > LISTE_MAX ? `${annonces.slice(0, LISTE_MAX).join(", ")}…` : annonces.join(", ");
  return t("server:sign_in_check.keys_summary", {
    announced: a || t("server:sign_in_check.no_algorithm"),
    published: compter(publiees) || t("server:sign_in_check.no_key"),
  });
}

/** Étape des clés : l'algorithme réglé doit être annoncé ou porté par une clé, et une clé doit pouvoir le vérifier ; une clé sans algorithme déclaré ne vaut que si le fournisseur signe ainsi pour ce client. */
function jugerCles(f: Fournisseur, m: ServerMetadata, jeu: unknown, cible: string): EtapeEssai {
  const alg = f.id_token_alg;
  const keys = (jeu as { keys?: unknown } | null)?.keys;
  const cles = (Array.isArray(keys) ? keys : []).flatMap((k: unknown) => {
    const c = cleDeSignature(k);
    return c === null ? [] : [c];
  });
  const resume = resumeCles(m, cles);
  const utiles = cles.filter((k) => cleConvient(k, alg));
  const portees = utiles.filter((k) => k["alg"] === alg).length;
  const sansAlg = utiles.length - portees;
  const annonce = m.id_token_signing_alg_values_supported?.includes(alg) === true;
  const echec = (detail: string): EtapeEssai => etape("jwks", "fail", detail, cible);
  if (portees === 0 && !annonce)
    return echec(t("server:sign_in_check.algorithm_unknown", { alg, summary: resume }));
  if (utiles.length === 0) return echec(t("server:sign_in_check.no_usable_key", { alg, summary: resume }));
  if (portees > 0)
    return etape(
      "jwks",
      "ok",
      t("server:sign_in_check.keys_readable", { count: portees, alg, summary: resume }),
      cible,
    );
  const famille = FAMILLE[alg.slice(0, 2)] ?? "";
  return etape(
    "jwks",
    alg === "RS256" ? "ok" : "warn",
    t("server:sign_in_check.keys_undeclared", { count: sansAlg, family: famille, alg, summary: resume }) +
      (alg === "RS256" ? "" : t("server:sign_in_check.check_with_trial")),
    cible,
  );
}

async function etapeCles(
  f: Fournisseur,
  m: ServerMetadata,
  c: ContexteEtapesOidc,
  cible: string,
): Promise<EtapeEssai> {
  const echec = (detail: string): EtapeEssai => etape("jwks", "fail", detail, cible);
  try {
    const rep = await c.fetch(m.jwks_uri ?? "", { headers: { accept: "application/json" } });
    if (rep.status !== 200) return echec(t("server:sign_in_check.status", { status: rep.status }));
    let jeu: unknown;
    try {
      jeu = JSON.parse(await rep.text());
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      return echec(t("server:sign_in_check.keys_not_json"));
    }
    return jugerCles(f, m, jeu, cible);
  } catch (e) {
    return echec(t(PHRASES_SORTANT[classifyError(e)]));
  }
}

function etapeAlgorithmes(f: Fournisseur, m: ServerMetadata, cible: string): EtapeEssai {
  const annonces = m.id_token_signing_alg_values_supported;
  if (annonces === undefined || !annonces.includes(f.id_token_alg))
    return etape(
      "algorithms",
      "fail",
      t("server:sign_in_check.algorithm_not_announced", { alg: f.id_token_alg }),
      cible,
    );
  if (annonces.some((a) => ALGOS_REFUSES.test(a)))
    return etape("algorithms", "warn", t("server:sign_in_check.weak_algorithms"), cible);
  return etape(
    "algorithms",
    "ok",
    t("server:sign_in_check.algorithm_announced", { alg: f.id_token_alg }),
    cible,
  );
}

function etapePkce(m: ServerMetadata, cible: string): EtapeEssai | null {
  return m.code_challenge_methods_supported?.includes("S256") === true
    ? null
    : etape("pkce", "warn", t("server:sign_in_check.no_pkce"), cible);
}

function etapeUserinfo(m: ServerMetadata, cible: string): EtapeEssai | null {
  return m[USERINFO_HORS_ORIGINE] === true
    ? etape("userinfo", "warn", t("server:sign_in_check.userinfo_other_origin"), cible)
    : null;
}

function etapeAuthentification(f: Fournisseur, m: ServerMetadata, cible: string): EtapeEssai {
  const methode = f.client_auth === "basic" ? "client_secret_basic" : "client_secret_post";
  const annonces = m.token_endpoint_auth_methods_supported;
  if (annonces === undefined)
    return etape(
      "client_auth",
      f.client_auth === "basic" ? "ok" : "warn",
      t("server:sign_in_check.auth_methods_unknown"),
      cible,
    );
  return annonces.includes(methode)
    ? etape("client_auth", "ok", t("server:sign_in_check.auth_method_announced", { method: methode }), cible)
    : etape(
        "client_auth",
        "fail",
        t("server:sign_in_check.auth_method_not_announced", { method: methode }),
        cible,
      );
}

/** Secret : enregistré, ou saisi mais pas encore enregistré (vérifié ensuite par « Tester »), sinon absent. */
function etapeSecret(enregistre: boolean, saisi: boolean): EtapeEssai {
  if (enregistre)
    return etape(
      "secret",
      "ok",
      t(saisi ? "server:sign_in_check.secret_to_replace" : "server:sign_in_check.secret_saved"),
    );
  return saisi
    ? etape("secret", "warn", t("server:sign_in_check.secret_not_saved"))
    : etape("secret", "fail", t("server:sign_in_check.no_secret"));
}

/** Étapes OIDC après une découverte valide ; les clés se lisent par le `fetch` borné du test. */
export async function etapesOidc(
  etapes: EtapeEssai[],
  f: Fournisseur,
  m: ServerMetadata,
  c: ContexteEtapesOidc,
): Promise<void> {
  const cible = hotePortHttps(f.issuer);
  etapes.push(
    etape(
      "endpoints",
      "ok",
      t(
        m.userinfo_endpoint === undefined
          ? "server:sign_in_check.endpoints"
          : "server:sign_in_check.endpoints_userinfo",
      ),
      cible,
    ),
  );
  etapes.push(etapeAlgorithmes(f, m, cible));
  etapes.push(await etapeCles(f, m, c, cible));
  const pkce = etapePkce(m, cible);
  if (pkce !== null) etapes.push(pkce);
  const info = etapeUserinfo(m, cible);
  if (info !== null) etapes.push(info);
  etapes.push(etapeAuthentification(f, m, cible));
  etapes.push(etapeSecret((await c.secretEnregistre(f)) !== null, c.secretSaisi === true));
  if (f.subject_claim !== "sub")
    etapes.push(
      etape("subject", "warn", t("server:sign_in_check.subject_claim", { claim: f.subject_claim })),
    );
  if (f.required_acr.length > 1) etapes.push(etape("acr", "warn", t("server:sign_in_check.several_levels")));
  if (m.pushed_authorization_request_endpoint !== undefined)
    etapes.push(etape("par", "warn", t("server:sign_in_check.par"), cible));
}
