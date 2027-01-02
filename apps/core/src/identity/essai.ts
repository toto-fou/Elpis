// SPDX-License-Identifier: MIT
/** apps/core/src/identity/essai.ts — "Check" button of a source: settings, prerequisites, name resolution, address, TLS, OIDC discovery and clock, given as steps of allowed fields. */
import { networkInterfaces } from "node:os";

import { adresseIpOuNul, bestEffort, estDict, HttpError } from "@elpis/common";
import type { JugeHote, VerdictHote } from "@elpis/http";
import type { ServerMetadata } from "openid-client";

import { t } from "../language";

import { defautsFournisseur, fusionner, hotePortHttps, validerFournisseur } from "./reglages";
import type { Fournisseur } from "./reglages";
import { etapesOidc } from "./oidc/essai";
import type { ContexteEtapesOidc } from "./oidc/essai";
import { adresseDecouverte, lireMetadonnees } from "./oidc/metadonnees";
import { etape, PHRASES_SORTANT as PHRASES } from "./etapes";
import type { EtapeEssai } from "./etapes";
import {
  classifyError,
  httpsClient,
  openTlsConnection,
  outboundHostJudge,
  lacksAlternativeName,
} from "./outbound";
import type { OutboundOptions } from "./outbound";

const DELAI_GLOBAL_MS = 20_000;
const JOURS_ALERTE = 30;
const ADRESSES_MAX = 5;

/** Sentence of a failed step: that of the code, or that of a certificate without alternative name. */
function phrase(e: unknown): string {
  return t(
    lacksAlternativeName(e) ? "server:sign_in_check.outbound.no_alternative_name" : PHRASES[classifyError(e)],
  );
}

export interface ResultatEssai {
  ok: boolean;
  steps: EtapeEssai[];
}

export interface ContexteEssai {
  /** Stored `auth.public_url` (empty when absent or not https). */
  readonly publicUrl: string;
  readonly cookieSecure: boolean;
  readonly adminsLocaux: number;
}

export interface OptionsEssai {
  readonly sortant?: OutboundOptions;
  readonly maintenant?: () => number;
  readonly delaiGlobalMs?: number;
  /** Addresses of this machine; by default those of its non-loopback interfaces. */
  readonly adressesLocales?: () => readonly string[];
  /** Reading of the stored client secret; without it, an OIDC test has no secret step. */
  readonly oidc?: Pick<ContexteEtapesOidc, "secretEnregistre">;
}

interface TestLance {
  /** Result delivered at the global deadline at the latest. */
  readonly resultat: Promise<ResultatEssai>;
  /** Real end of the work (resolutions and connections included), never rejected. */
  readonly termine: Promise<void>;
}

/** Judge called once per `host:port` (what the "address" step shows is what the connections use), which neither starts nor returns anything once the deadline has fired. */
function jugeUnique(base: JugeHote, signal: AbortSignal): JugeHote {
  const vus = new Map<string, Promise<VerdictHote>>();
  return async (hote, port) => {
    signal.throwIfAborted();
    const cle = `${hote}:${port}`;
    let v = vus.get(cle);
    if (v === undefined) {
      v = base(hote, port);
      vus.set(cle, v);
    }
    const verdict = await v;
    signal.throwIfAborted();
    return verdict;
  };
}

function cleIp(texte: string): string | null {
  const a = adresseIpOuNul(texte);
  return a === null ? null : `${a.version}:${a.valeur}`;
}

function adressesDeLaMachine(): string[] {
  return Object.values(networkInterfaces()).flatMap((l) =>
    (l ?? []).filter((i) => !i.internal).map((i) => i.address),
  );
}

function coupe(hotePort: string): { hote: string; port: number } {
  const i = hotePort.lastIndexOf(":");
  return { hote: hotePort.slice(0, i).replace(/^\[(.*)\]$/su, "$1"), port: Number(hotePort.slice(i + 1)) };
}

function dateIso(secondes: number): string {
  return new Date(secondes * 1000).toISOString().slice(0, 10);
}

function motifRefus(motif: string): string {
  const ip = /\(([0-9a-fA-F:.]{2,45})\)/u.exec(motif)?.[1];
  return t("server:sign_in_check.address_refused", { ip: ip === undefined ? "" : ` (${ip})` });
}

/** Resolution, address and TLS of an address; a failed step skips the following ones. */
async function etapesAdresse(
  etapes: EtapeEssai[],
  cible: string,
  juge: JugeHote,
  sortant: OutboundOptions,
  maintenant: () => number,
  locales: ReadonlySet<string>,
): Promise<void> {
  const { hote, port } = coupe(cible);
  const litterale = adresseIpOuNul(hote) !== null;
  let v: VerdictHote;
  try {
    v = await juge(hote, port);
  } catch {
    etapes.push(etape("resolve", "fail", t(PHRASES.resolution), cible));
    return;
  }
  if (v.motif?.startsWith("unresolvable_host")) {
    etapes.push(etape("resolve", "fail", t(PHRASES.resolution), cible));
    return;
  }
  etapes.push(
    etape(
      "resolve",
      "ok",
      t(litterale ? "server:sign_in_check.literal_address" : "server:sign_in_check.name_resolved"),
      cible,
    ),
  );
  if (v.motif !== null) {
    etapes.push(etape("address", "fail", motifRefus(v.motif), cible));
    return;
  }
  const liste = v.adresses.slice(0, ADRESSES_MAX).join(", ");
  const machine = v.adresses.some((a) => locales.has(cleIp(a) ?? ""));
  etapes.push(
    etape(
      "address",
      machine ? "warn" : "ok",
      t("server:sign_in_check.address_allowed", { addresses: liste }) +
        (machine ? t("server:sign_in_check.address_of_this_machine") : ""),
      cible,
    ),
  );
  try {
    const { socket, certificat: c } = await openTlsConnection(hote, port, { ...sortant, juger: juge });
    socket.destroy();
    const jours = Math.floor((c.valide_au - maintenant() / 1000) / 86_400);
    const decrit = t("server:sign_in_check.certificate", {
      version: c.version_tls,
      subject: c.sujet || "?",
      issuer: c.emetteur || "?",
      from: dateIso(c.valide_du),
      to: dateIso(c.valide_au),
      count: jours,
      address: c.adresse,
    });
    etapes.push(etape("tls", jours < JOURS_ALERTE ? "warn" : "ok", decrit, cible));
  } catch (e) {
    etapes.push(etape("tls", "fail", phrase(e), cible));
  }
}

/** OIDC discovery, clock skew from the `Date` header of the same answer, then the OIDC steps specific to the provider. */
async function etapesDecouverte(
  etapes: EtapeEssai[],
  f: Fournisseur,
  juge: JugeHote,
  sortant: OutboundOptions,
  maintenant: () => number,
  oidc: OptionsEssai["oidc"],
  secretSaisi: boolean,
): Promise<void> {
  const client = httpsClient({ ...sortant, juger: juge });
  const cible = hotePortHttps(f.issuer);
  try {
    let lu: { statut: number; texte: string; date: string | null };
    try {
      const rep = await client.fetch(adresseDecouverte(f.issuer), {
        headers: { accept: "application/json" },
      });
      lu = { statut: rep.status, texte: await rep.text(), date: rep.headers.get("date") };
    } catch (e) {
      etapes.push(etape("discovery", "fail", phrase(e), cible));
      return;
    }
    const d = decouverte(f, lu.statut, lu.texte, cible);
    etapes.push(d.etape);
    etapes.push(horloge(f, lu.date, maintenant, cible));
    if (d.metadonnees !== null && oidc !== undefined)
      await etapesOidc(etapes, f, d.metadonnees, {
        fetch: client.fetch,
        secretEnregistre: oidc.secretEnregistre,
        secretSaisi,
      });
  } finally {
    await bestEffort("[sso] test client close", () => client.fermer());
  }
}

function decouverte(
  f: Fournisseur,
  statut: number,
  texte: string,
  cible: string,
): { etape: EtapeEssai; metadonnees: ServerMetadata | null } {
  const echec = (detail: string): { etape: EtapeEssai; metadonnees: null } => ({
    etape: etape("discovery", "fail", detail, cible),
    metadonnees: null,
  });
  if (statut !== 200) return echec(t("server:sign_in_check.status", { status: statut }));
  let doc: unknown;
  try {
    doc = JSON.parse(texte);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return echec(t("server:sign_in_check.not_json"));
  }
  const v = lireMetadonnees(doc, f.issuer);
  if (!v.ok) return echec(v.raison);
  return {
    etape: etape("discovery", "ok", t("server:sign_in_check.discovery_valid"), cible),
    metadonnees: v.metadonnees,
  };
}

function horloge(f: Fournisseur, date: string | null, maintenant: () => number, cible: string): EtapeEssai {
  const remote = date === null ? NaN : Date.parse(date);
  if (!Number.isFinite(remote)) return etape("clock", "warn", t("server:sign_in_check.no_time"), cible);
  const ecart = Math.round((remote - maintenant()) / 1000);
  const abs = Math.abs(ecart);
  const detail = t("server:sign_in_check.clock_skew", { skew: ecart, tolerance: f.clock_skew_sec });
  if (abs > f.clock_skew_sec) return etape("clock", "fail", detail, cible);
  return etape("clock", abs > f.clock_skew_sec / 2 ? "warn" : "ok", detail, cible);
}

function prerequis(c: ContexteEssai): EtapeEssai {
  const manque: string[] = [];
  if (c.publicUrl === "") manque.push(t("server:sign_in_check.no_public_address"));
  if (!c.cookieSecure) manque.push(t("server:sign_in_check.no_https"));
  if (c.adminsLocaux < 1) manque.push(t("server:sign_in_check.no_local_admin"));
  return manque.length === 0
    ? etape("prerequisites", "ok", t("server:sign_in_check.prerequisites_met"))
    : etape(
        "prerequisites",
        "fail",
        t("server:sign_in_check.to_fix", { list: manque.join(t("server:sign_in_check.separator")) }),
      );
}

const CLES_D_ETAT = ["has_secret", "tested", "active", "identities", "secret_entered"];

/** Settings of the form, without the state it shows (secret, trial, activity, identities); a provider is tried before its client is known. */
function reglagesDuFormulaire(brut: unknown): unknown {
  if (!estDict(brut) || brut["type"] !== "oidc") return brut;
  const sans = Object.fromEntries(Object.entries(brut).filter(([k]) => !CLES_D_ETAT.includes(k)));
  return fusionner(defautsFournisseur(), { ...sans, client_id: sans["client_id"] || "not-typed-yet" });
}

async function corps(
  etapes: EtapeEssai[],
  reglages: unknown,
  contexte: ContexteEssai,
  o: OptionsEssai,
  signal: AbortSignal,
): Promise<void> {
  const maintenant = o.maintenant ?? Date.now;
  let f: Fournisseur;
  try {
    f = validerFournisseur(reglagesDuFormulaire(reglages));
    etapes.push(etape("settings", "ok", t("server:sign_in_check.settings_valid")));
  } catch (e) {
    etapes.push(
      etape(
        "settings",
        "fail",
        e instanceof HttpError ? e.message : t("server:sign_in_check.settings_invalid"),
      ),
    );
    etapes.push(prerequis(contexte));
    return;
  }
  etapes.push(prerequis(contexte));
  const sortant: OutboundOptions = { ...o.sortant, caPem: f.ca_pem, signal };
  const juge = jugeUnique(o.sortant?.juger ?? outboundHostJudge(o.sortant?.resolve), signal);
  const locales = new Set((o.adressesLocales ?? adressesDeLaMachine)().map((a) => cleIp(a) ?? ""));
  const n = etapes.length;
  await etapesAdresse(etapes, hotePortHttps(f.issuer), juge, sortant, maintenant, locales);
  if (!signal.aborted && etapes.slice(n).every((e) => e.level !== "fail"))
    await etapesDecouverte(
      etapes,
      f,
      juge,
      sortant,
      maintenant,
      o.oidc,
      estDict(reglages) && reglages["secret_entered"] === true,
    );
}

/** Starts the test of a provider without ever throwing: `resultat` is delivered at the global deadline at the latest, which also stops the work (no more resolution or connection starts); `termine` settles only at the real end of the work. */
export function lancerTest(
  reglages: unknown,
  contexte: ContexteEssai,
  options: OptionsEssai = {},
): TestLance {
  const etapes: EtapeEssai[] = [];
  const global = options.delaiGlobalMs ?? DELAI_GLOBAL_MS;
  const arret = new AbortController();
  let minuteur: NodeJS.Timeout | undefined;
  const limite = new Promise<"delai">((r) => {
    minuteur = setTimeout(() => {
      arret.abort();
      r("delai");
    }, global);
  });
  const travail = corps(etapes, reglages, contexte, options, arret.signal).then(
    () => "fini" as const,
    () => "erreur" as const,
  );
  const resultat = Promise.race([travail, limite]).then((fin) => {
    const steps = [...etapes];
    if (fin === "delai")
      steps.push(
        etape("timeout", "fail", t("server:sign_in_check.timed_out", { count: Math.round(global / 1000) })),
      );
    if (fin === "erreur") steps.push(etape("internal", "fail", t("server:sign_in_check.internal")));
    const ok = steps.every((e) => e.level !== "fail");
    return { ok, steps };
  });
  const termine = travail.then(() => clearTimeout(minuteur));
  return { resultat, termine };
}
