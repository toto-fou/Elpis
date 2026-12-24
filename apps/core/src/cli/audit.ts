// SPDX-License-Identifier: MIT
/** apps/core/src/cli/audit.ts — `./elpis audit verify`: verification of the security log (signatures, continuous numbers, clean stops). */
import { existsSync, readFileSync } from "node:fs";

import {
  defaultAuditDir,
  defaultAuditKeyPath,
  AUDIT_DAY,
  readAuditKey,
  verifierJournalAudit,
} from "@elpis/security";
import type { ResultatVerificationAudit } from "@elpis/security";

import type { Sorties } from "./commun";
import type { RetainAudit } from "./log-cli";

const USAGE =
  "usage : ./elpis audit verify [--from AAAA-MM-JJ] [--to AAAA-MM-JJ] [--key CHEMIN]… [--host NOM]\n";

function readOptions(
  argv: readonly string[],
): { du: string | null; au: string | null; cles: string[]; hote: string | null } | string {
  const o = {
    du: null as string | null,
    au: null as string | null,
    cles: [] as string[],
    hote: null as string | null,
  };
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]];
    if (value === undefined) return `option sans valeur : ${name}`;
    if (name === "--from" || name === "--to") {
      if (!AUDIT_DAY.test(value)) return `date attendue au format AAAA-MM-JJ : ${value}`;
      o[name === "--from" ? "du" : "au"] = value;
    } else if (name === "--key") o.cles.push(value);
    else if (name === "--host") o.hote = value;
    else return `option inconnue : ${name}`;
  }
  return o;
}

const listLines = (l: readonly { fichier: string; ligne: number }[]): string =>
  l
    .slice(0, 10)
    .map((x) => `${x.fichier}:${x.ligne}`)
    .join(", ") + (l.length > 10 ? `, … (${l.length})` : "");

/** Readable summary of a verification (one line per aspect, then the anomalies). */
function verificationSummary(dir: string, r: ResultatVerificationAudit): string {
  const n = (x: number): string => x.toLocaleString("fr-FR");
  const t = r.totaux;
  const period = r.fichiers.length
    ? `du ${r.fichiers[0]?.slice(6, 16)} au ${r.fichiers.at(-1)?.slice(6, 16)}`
    : "aucun fichier";
  const withoutStop = r.ecrivains.filter((e) => !e.arretPropre).length;
  const lines = [
    `Journal de sécurité : ${dir} (${n(r.fichiers.length)} fichier(s), ${period})`,
    `  lignes : ${n(r.lignes)}${r.v0 ? ` (dont ${n(r.v0)} au format v0)` : ""}`,
    `  signatures : ${n(r.valides)} valide(s), ${n(t.signaturesInvalides)} invalide(s), ` +
      `${n(r.cleInconnue)} de clé inconnue, ${n(r.sansSignature)} sans signature`,
    `  continuité : ${n(t.trous)} trou(s), ${n(t.desordres)} désordre(s), ${n(t.illisibles)} illisible(s), ` +
      `${n(t.horsFichier)} hors de leur fichier`,
    `  écrivains : ${n(r.ecrivains.length)}${withoutStop ? ` (${n(withoutStop)} sans arrêt propre : encore actifs ou arrêtés brutalement)` : ""}`,
  ];
  if (t.signaturesInvalides) lines.push(`  ✗ signatures invalides : ${listLines(r.signaturesInvalides)}`);
  for (const x of r.trous.slice(0, 10))
    lines.push(
      x.nature === "fichiers"
        ? `  ✗ fichiers manquants au début : ${x.fichier} est postérieur au fichier gardé par la dernière purge (kept_from)`
        : `  ✗ lignes manquantes (${x.nature}) : ${x.hote}/${x.service} écrivain ${x.boot}, n° ${x.de}` +
            `${x.a > x.de ? ` à ${x.a}` : ""} (près de ${x.fichier}:${x.ligne})`,
    );
  if (t.desordres) lines.push(`  ✗ lignes en désordre ou en double : ${listLines(r.desordres)}`);
  if (t.illisibles) lines.push(`  ✗ lignes illisibles : ${listLines(r.illisibles)}`);
  if (t.incoherences)
    lines.push(`  ✗ clé ou hôte incohérents pour un écrivain : ${listLines(r.incoherences)}`);
  if (t.horsFichier) lines.push(`  ✗ lignes hors du jour de leur fichier : ${listLines(r.horsFichier)}`);
  if (t.v0Tardives) lines.push(`  ✗ lignes au format v0 après des lignes v1 : ${listLines(r.v0Tardives)}`);
  if (t.nonVerifiees)
    lines.push(`  ⚠ lignes non vérifiées (non signées ou clé inconnue) : ${listLines(r.nonVerifiees)}`);
  if (t.doublons)
    lines.push(
      `  ⚠ lignes reçues deux fois, identiques et signées (rejeu de la file rsyslog) : ${listLines(r.doublons)}`,
    );
  for (const f of r.finsIncertaines.slice(0, 10))
    lines.push(
      `  ⚠ ${f.hote}/${f.service} écrivain ${f.boot} silencieux après ${new Date(f.dernierTs * 1000).toISOString()} ` +
        "sans ligne de fin : arrêt brutal, ou dernières lignes supprimées",
    );
  for (const m of r.motifs.slice(0, 10)) lines.push(`  ⚠ ${m.texte}`);
  // Reasons of an unverified status: signatures, then end or start of the log not established.
  const reasons = [
    ...(t.nonVerifiees || r.valides < r.signees || r.signees === 0
      ? ["signatures absentes ou clé manquante (--key)"]
      : []),
    ...(r.motifs.some((m) => m.nature !== "purge_sans_borne")
      ? ["fin du journal non établie (--to pour une période close)"]
      : []),
    ...(r.motifs.some((m) => m.nature === "purge_sans_borne") ? ["début du journal non établi"] : []),
  ];
  lines.push(
    r.statut === "intact"
      ? "  ✓ intègre : toutes les lignes signées et valides, aucun trou\n" +
          "  rappel : une vérification locale ne protège pas contre le compte de service, qui peut réécrire et re-signer le journal ; la preuve est la copie centrale"
      : r.statut === "vide"
        ? "  ⚠ rien à vérifier : aucune ligne sur la période"
        : r.statut === "non_verifie"
          ? `  ⚠ NON vérifié : ${reasons.join(" ; ")}`
          : "  ✗ anomalies : intégrité NON établie",
  );
  return lines.join("\n") + "\n";
}

/** Key read for the verification: error message if the file is missing, unreadable or too short. */
function verificationKey(filePath: string): Buffer | string {
  let raw: Buffer;
  try {
    raw = readFileSync(filePath);
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    return code === "ENOENT" ? `clé absente : ${filePath}` : `clé illisible (${String(code)}) : ${filePath}`;
  }
  return (
    readAuditKey(filePath) ??
    (raw.length ? `clé trop courte (< 32 octets) : ${filePath}` : `clé vide : ${filePath}`)
  );
}

/** `audit verify`: 0 intact, 1 anomalies, 2 invalid command or key, 3 not verified (unsigned lines, unknown key, nothing to verify). */
export async function auditCommand(
  argv: readonly string[],
  s: Sorties,
  env: NodeJS.ProcessEnv = process.env,
  retenir?: RetainAudit,
): Promise<number> {
  if (argv[0] !== "verify") {
    s.erreur(USAGE);
    return 2;
  }
  const o = readOptions(argv.slice(1));
  if (typeof o === "string") {
    s.erreur(`${o}\n${USAGE}`);
    return 2;
  }
  if (o.du !== null && o.au !== null && o.du > o.au) {
    s.erreur(`--from suit --to\n${USAGE}`);
    return 2;
  }
  const dir = defaultAuditDir(env, existsSync);
  const explicit = o.cles.length > 0;
  const loaded = (explicit ? o.cles : [defaultAuditKeyPath(env)]).map((c) => verificationKey(c));
  const errors = loaded.filter((c): c is string => typeof c === "string");
  if (explicit && errors.length) {
    s.erreur(`${errors.join("\n")}\n`);
    return 2;
  }
  const cles = loaded.filter((c): c is Buffer => typeof c !== "string");
  const r = await verifierJournalAudit({ dossier: dir, du: o.du, au: o.au, cles, hote: o.hote });
  s.sortie(verificationSummary(dir, r));
  retenir?.({ from: o.du, to: o.au, intact: r.integre, status: r.statut });
  if (r.statut === "anomalies") return 1;
  // Signed lines without a usable key: the default key is missing or unreadable by this account.
  if (!cles.length && r.signees > 0) {
    s.erreur(`${errors.join("\n")}\nlignes signées sans clé pour les vérifier : --key CHEMIN\n`);
    return 2;
  }
  return r.statut === "intact" ? 0 : 3;
}
