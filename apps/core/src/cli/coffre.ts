// SPDX-License-Identifier: MIT
/** apps/core/src/cli/coffre.ts — `./elpis vault status|rekey|doctor` et `./elpis secret ls` : clé du coffre (source, kid, secrets d'une autre clé), rechiffrement depuis une ancienne clé, métadonnées des secrets (jamais de valeur). */
import { readFileSync } from "node:fs";
import { dirname } from "node:path";

import { config } from "@elpis/config";
import { estTableAbsente } from "@elpis/db";
import type { Base } from "@elpis/db";
import {
  cleCoffre,
  configurerCoffre,
  etatCleCoffre,
  lireCleCoffre,
  reglagesCoffreDeLEnvironnement,
  validerCleCoffre,
} from "@elpis/security";
import type { CleCoffre, ReglagesCoffre } from "@elpis/security";

import { rechiffrerCoffre, secretsParCle } from "../secrets/cle";
import { COLONNES_SECRET, porteeDe } from "../secrets/stockage";
import type { LigneSecret } from "../secrets/stockage";
import { baseALaDemande } from "./commun";
import type { Sorties } from "./commun";
import type { RetainAudit } from "./log-cli";

const USAGE_VAULT = "usage: ./elpis vault status | ./elpis vault rekey --from FILE\n";
const USAGE_SECRET = "usage: ./elpis secret ls [--user ACCOUNT]\n";

interface OptionsCoffre {
  env?: NodeJS.ProcessEnv;
  /** Source de la clé (défaut : l'environnement et le dossier de la base) ; les essais n'ont pas à lire /etc/elpis. */
  reglages?: ReglagesCoffre;
  /** Base à ouvrir (défaut : celle de la configuration, ouverte au premier usage). */
  ouvrir?: () => Base;
  retenir?: RetainAudit;
  /** Texte lu par `check-key` (défaut : l'entrée standard). */
  entree?: () => string;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Réglages de la clé (donnés, sinon lus dans l'environnement), posés pour ce process. */
function reglages(o: OptionsCoffre): ReglagesCoffre {
  const r = o.reglages ?? reglagesCoffreDeLEnvironnement(o.env ?? process.env, dirname(config.DB_PATH));
  configurerCoffre(r);
  return r;
}

/** Secrets comptés par clé ; table absente (services pas encore redémarrés depuis la mise à jour) : aucun. */
async function compter(base: Base): Promise<Awaited<ReturnType<typeof secretsParCle>>> {
  try {
    return await secretsParCle(base);
  } catch (e) {
    if (estTableAbsente(e)) return { total: 0, instance: 0, webhooks: 0, parKid: new Map() };
    throw e;
  }
}

/** Secrets d'une autre clé que `kid`, avec le détail par clé. */
function autresCles(parKid: ReadonlyMap<string, number>, kid: string | null): { n: number; detail: string } {
  const autres = [...parKid].filter(([k]) => k !== kid);
  return {
    n: autres.reduce((s, [, n]) => s + n, 0),
    detail: autres.map(([k, n]) => `kid ${k}: ${n}`).join(", "),
  };
}

const CLE_PERDUE =
  "restore /etc/elpis/vault.key (copy kept off this machine); no fallback key is created while " +
  "secrets remain (without the key: sudo ./elpis vault setup, then rotate each secret with its " +
  "value)";

function ligneCle(e: ReturnType<typeof etatCleCoffre>): string {
  if (e.erreur !== null) return `Vault key: unavailable (${e.erreur})`;
  if (e.source === "env") return `Vault key: ELPIS_VAULT_KEY (environment), kid ${e.kid ?? "?"}`;
  if (e.source === "fichier") return `Vault key: ${e.chemin ?? "?"} (system file), kid ${e.kid ?? "?"}`;
  if (e.source === "repli")
    return (
      `Vault key: ${e.chemin ?? "?"} (fallback in the database folder, carried by its backups; sudo ` +
      `./elpis vault setup puts a key outside the database), kid ${e.kid ?? "?"}`
    );
  return (
    "Vault key: none (created as a fallback with the first secret; sudo ./elpis vault setup creates " +
    "/etc/elpis/vault.key)"
  );
}

/** `vault status` : 0 si la clé est lisible et chaque secret chiffré par elle, 1 sinon. */
async function statut(s: Sorties, base: Base, r: ReglagesCoffre): Promise<number> {
  const e = etatCleCoffre(r);
  s.sortie(`${ligneCle(e)}\n`);
  let c: Awaited<ReturnType<typeof compter>>;
  try {
    c = await compter(base);
  } catch (err) {
    s.erreur(`database unreachable: ${message(err)}\n`);
    return 1;
  }
  s.sortie(`Secrets: ${c.total} (${c.total - c.instance} of accounts, ${c.instance} of the instance)\n`);
  if (c.webhooks > 0) s.sortie(`Webhook secrets of the routines: ${c.webhooks}\n`);
  const autres = autresCles(c.parKid, e.kid);
  if (e.erreur === null && e.kid === null && c.total + c.webhooks > 0)
    s.sortie(`No key to read them: ${CLE_PERDUE}\n`);
  else if (autres.n > 0)
    s.sortie(
      `Encrypted with another key: ${autres.n} (${autres.detail}): ./elpis vault rekey --from <old key>\n`,
    );
  return e.erreur !== null || autres.n > 0 ? 1 : 0;
}

/** `vault doctor` : lignes « niveau<TAB>texte » pour `./elpis doctor` (clé de repli, clé illisible, secrets d'une autre clé). */
async function diagnostic(s: Sorties, base: Base, r: ReglagesCoffre): Promise<number> {
  const ligne = (niveau: "ok" | "warn" | "info", texte: string): void =>
    s.sortie(`${niveau}\tvault (Secrets): ${texte}\n`);
  const e = etatCleCoffre(r);
  if (e.erreur !== null) ligne("warn", `${e.erreur} (sudo ./elpis vault setup, or the key's permissions)`);
  else if (e.source === "env") ligne("ok", `key ELPIS_VAULT_KEY (kid ${e.kid ?? "?"})`);
  else if (e.source === "fichier") ligne("ok", `key ${e.chemin ?? "?"} (kid ${e.kid ?? "?"})`);
  else if (e.source === "repli")
    ligne(
      "warn",
      `fallback key ${e.chemin ?? "?"}, carried by the database backups (sudo ./elpis vault setup, ` +
        `then ./elpis vault rekey --from ${e.chemin ?? "<fallback>"})`,
    );
  let c: Awaited<ReturnType<typeof compter>>;
  try {
    c = await compter(base);
  } catch (err) {
    ligne("info", `secrets not counted (database unreachable: ${message(err)})`);
    return 0;
  }
  if (e.erreur === null && e.source === "absente") {
    if (c.total + c.webhooks > 0)
      ligne("warn", `${c.total + c.webhooks} secret(s) and no key to read them: ${CLE_PERDUE}`);
    else ligne("info", "no key and no secret (sudo ./elpis vault setup before the first secret)");
    return 0;
  }
  const autres = autresCles(c.parKid, e.kid);
  if (e.kid !== null && autres.n > 0)
    ligne(
      "warn",
      `${autres.n} secret(s) encrypted with another key (${autres.detail}): ./elpis vault rekey --from ` +
        `<old key>${e.source === "repli" ? " (if /etc/elpis/vault.key is gone: restore it, then restart)" : ""}`,
    );
  return 0;
}

/** `vault check-key` : validateur des clés partagé avec `sudo ./elpis vault setup` (clé lue sur l'entrée standard, jamais en argument) ; 0 et le kid, sinon 1 et le motif. */
function verifierCle(s: Sorties, entree: () => string): number {
  const v = validerCleCoffre(entree());
  if ("motif" in v) {
    s.erreur(`invalid vault key: ${v.motif}\n`);
    return 1;
  }
  s.sortie(`kid ${v.kid}\n`);
  return 0;
}

/** `vault rekey --from FICHIER` : secrets de l'ancienne clé rechiffrés avec la clé courante (jamais créée ici) ; 1 si un secret n'a pas pu l'être, 3 s'il reste des secrets d'une autre clé (tierce, ou changés pendant le passage). */
async function rechiffrer(
  argv: readonly string[],
  s: Sorties,
  base: Base,
  retenir?: RetainAudit,
): Promise<number> {
  const fichier = argv[1];
  if (argv.length !== 2 || argv[0] !== "--from" || !fichier) {
    s.erreur(USAGE_VAULT);
    return 2;
  }
  let ancienne: CleCoffre;
  let courante: CleCoffre | null;
  try {
    ancienne = lireCleCoffre(fichier);
    courante = cleCoffre();
  } catch (e) {
    s.erreur(`${message(e)}\n`);
    return 2;
  }
  if (courante === null) {
    s.erreur("no current vault key: sudo ./elpis vault setup first\n");
    return 2;
  }
  if (courante.kid === ancienne.kid) {
    s.sortie(`${fichier} is the current key (kid ${courante.kid}): nothing to re-encrypt.\n`);
    return 0;
  }
  retenir?.({ from_kid: ancienne.kid, to_kid: courante.kid }, "vault.key.rekeyed");
  const r = await rechiffrerCoffre(base, ancienne, courante);
  retenir?.({ rekeyed: r.rechiffres, failed: r.echecs, remaining: r.restants });
  s.sortie(
    `${r.rechiffres} secret(s) re-encrypted (kid ${ancienne.kid} → ${courante.kid})${r.echecs ? `, ${r.echecs} failed` : ""}.\n`,
  );
  if (r.echoues?.length)
    s.erreur(`secrets not re-encrypted (decryption or invalid type): ${r.echoues.join(", ")}\n`);
  if (r.restants > 0)
    s.sortie(`${r.restants} secret(s) still encrypted with another key: ./elpis vault status\n`);
  return r.echecs > 0 ? 1 : r.restants > 0 ? 3 : 0;
}

/** `./elpis vault` : status, rekey, doctor (pour `./elpis doctor`), check-key (pour `vault setup`) ; `setup` est fait par le lanceur (root). */
export async function commandeVault(
  argv: readonly string[],
  s: Sorties,
  o: OptionsCoffre = {},
): Promise<number> {
  const sous = argv[0];
  if (sous !== "status" && sous !== "rekey" && sous !== "doctor" && sous !== "check-key") {
    s.erreur(USAGE_VAULT);
    return 2;
  }
  if (sous !== "rekey" && argv.length !== 1) {
    s.erreur(USAGE_VAULT);
    return 2;
  }
  if (sous === "check-key")
    return verifierCle(s, o.entree ?? (() => readFileSync(0, "latin1").slice(0, 4096)));
  const r = reglages(o);
  const b = baseALaDemande(o.ouvrir);
  try {
    if (sous === "status") return await statut(s, b.base, r);
    if (sous === "doctor") return await diagnostic(s, b.base, r);
    return await rechiffrer(argv.slice(1), s, b.base, o.retenir);
  } finally {
    await b.fermer();
  }
}

const COLONNES_LISTE = COLONNES_SECRET.split(", ")
  .map((c) => `v.${c}`)
  .join(", ");

/** Portée lisible en une colonne. */
function textePortee(l: LigneSecret): string {
  const p = porteeDe(l) as Record<string, unknown>;
  if (Array.isArray(p["origins"])) return (p["origins"] as string[]).join(",");
  if (typeof p["host"] === "string") return p["host"];
  if (typeof p["connector_id"] === "number") return `connector ${p["connector_id"]}`;
  if (typeof p["server"] === "string") return `server ${p["server"]}`;
  return "-";
}

const date = (t: number | null): string =>
  t === null ? "-" : `${new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ")}Z`;

/** Tableau aligné : en-tête puis lignes. */
function tableau(lignes: readonly (readonly string[])[]): string {
  const largeurs =
    lignes[0]?.map((_, i) => Math.max(...lignes.map((l) => Array.from(l[i] ?? "").length))) ?? [];
  return lignes
    .map((l) =>
      l
        .map((c, i) => (i === l.length - 1 ? c : c + " ".repeat((largeurs[i] ?? 0) - Array.from(c).length)))
        .join("  "),
    )
    .join("\n");
}

/** `secret ls [--user COMPTE]` : métadonnées des secrets (instance d'abord, puis par compte et par nom), jamais de valeur. */
export async function commandeSecret(
  argv: readonly string[],
  s: Sorties,
  o: OptionsCoffre = {},
): Promise<number> {
  const compte = argv.length === 3 && argv[1] === "--user" ? argv[2] : null;
  if (argv[0] !== "ls" || (argv.length !== 1 && !compte)) {
    s.erreur(USAGE_SECRET);
    return 2;
  }
  const kid = etatCleCoffre(reglages(o)).kid;
  const b = baseALaDemande(o.ouvrir);
  try {
    if (compte && !(await b.base.get("SELECT id FROM users WHERE username = ?", [compte]))) {
      s.erreur(`unknown account: ${compte}\n`);
      return 2;
    }
    let lignes: (LigneSecret & { owner_name: string | null })[];
    try {
      lignes = await b.base.all<LigneSecret & { owner_name: string | null } & Record<string, unknown>>(
        `SELECT ${COLONNES_LISTE}, u.username AS owner_name FROM vault_secrets v ` +
          `LEFT JOIN users u ON u.id = v.user_id${compte ? " WHERE u.username = ?" : ""} ` +
          "ORDER BY CASE WHEN v.user_id IS NULL THEN 0 ELSE 1 END, u.username, v.name",
        compte ? [compte] : [],
      );
    } catch (e) {
      if (!estTableAbsente(e)) throw e;
      lignes = [];
    }
    if (lignes.length === 0) {
      s.sortie(compte ? `No secret for ${compte}.\n` : "No secret.\n");
      return 0;
    }
    const entete = ["ID", "OWNER", "NAME", "KIND", "SCOPE", "LOGIN", "STATE", "VERSION"];
    const lignesTexte = lignes.map((l) => [
      String(l.id),
      l.user_id === null ? "(instance)" : (l.owner_name ?? `#${l.user_id}`),
      l.name,
      l.kind,
      textePortee(l),
      l.username ?? "-",
      l.state,
      String(l.version),
      String(l.use_count ?? 0),
      date(l.last_used_at === null ? null : Number(l.last_used_at)),
      kid !== null && l.kid === kid ? "current" : `other (kid ${l.kid})`,
    ]);
    s.sortie(`${tableau([[...entete, "USES", "LAST USE", "KEY"], ...lignesTexte])}\n`);
    return 0;
  } finally {
    await b.fermer();
  }
}
