// SPDX-License-Identifier: MIT
/** apps/core/src/cli/audit.ts — `./elpis audit verify` : vérification du journal de sécurité (signatures, numéros continus, arrêts propres). */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { config } from "@elpis/config";
import { defaultAuditKeyPath, JOUR_AUDIT, lireCleAudit, verifierJournalAudit } from "@elpis/security";
import type { ResultatVerificationAudit } from "@elpis/security";

import type { Sorties } from "./commun";
import type { RetenirAudit } from "./journal-cli";

const USAGE =
  "usage : ./elpis audit verify [--from AAAA-MM-JJ] [--to AAAA-MM-JJ] [--key CHEMIN]… [--host NOM]\n";

/** Folder of the journal, never created here (a command run as root must not create the services' folder): `ELPIS_AUDIT_DIR`, else /var/lib/elpis/audit when it exists, else `<dataDir>/logs/audit`. */
export function dossierAudit(env: NodeJS.ProcessEnv, dataDir: string): string {
  const explicite = env["ELPIS_AUDIT_DIR"];
  if (explicite) return explicite;
  return existsSync("/var/lib/elpis/audit") ? "/var/lib/elpis/audit" : join(dataDir, "logs", "audit");
}

function lireOptions(
  argv: readonly string[],
): { du: string | null; au: string | null; cles: string[]; hote: string | null } | string {
  const o = {
    du: null as string | null,
    au: null as string | null,
    cles: [] as string[],
    hote: null as string | null,
  };
  for (let i = 0; i < argv.length; i += 2) {
    const [nom, valeur] = [argv[i], argv[i + 1]];
    if (valeur === undefined) return `option sans valeur : ${nom}`;
    if (nom === "--from" || nom === "--to") {
      if (!JOUR_AUDIT.test(valeur)) return `date attendue au format AAAA-MM-JJ : ${valeur}`;
      o[nom === "--from" ? "du" : "au"] = valeur;
    } else if (nom === "--key") o.cles.push(valeur);
    else if (nom === "--host") o.hote = valeur;
    else return `option inconnue : ${nom}`;
  }
  return o;
}

const liste = (l: readonly { fichier: string; ligne: number }[]): string =>
  l
    .slice(0, 10)
    .map((x) => `${x.fichier}:${x.ligne}`)
    .join(", ") + (l.length > 10 ? `, … (${l.length})` : "");

/** Résumé lisible d'une vérification (une ligne par aspect, puis les anomalies). */
function resumeVerification(dossier: string, r: ResultatVerificationAudit): string {
  const n = (x: number): string => x.toLocaleString("fr-FR");
  const t = r.totaux;
  const periode = r.fichiers.length
    ? `du ${r.fichiers[0]?.slice(6, 16)} au ${r.fichiers.at(-1)?.slice(6, 16)}`
    : "aucun fichier";
  const sansArret = r.ecrivains.filter((e) => !e.arretPropre).length;
  const lignes = [
    `Journal de sécurité : ${dossier} (${n(r.fichiers.length)} fichier(s), ${periode})`,
    `  lignes : ${n(r.lignes)}${r.v0 ? ` (dont ${n(r.v0)} au format v0)` : ""}`,
    `  signatures : ${n(r.valides)} valide(s), ${n(t.signaturesInvalides)} invalide(s), ` +
      `${n(r.cleInconnue)} de clé inconnue, ${n(r.sansSignature)} sans signature`,
    `  continuité : ${n(t.trous)} trou(s), ${n(t.desordres)} désordre(s), ${n(t.illisibles)} illisible(s), ` +
      `${n(t.horsFichier)} hors de leur fichier`,
    `  écrivains : ${n(r.ecrivains.length)}${sansArret ? ` (${n(sansArret)} sans arrêt propre : encore actifs ou arrêtés brutalement)` : ""}`,
  ];
  if (t.signaturesInvalides) lignes.push(`  ✗ signatures invalides : ${liste(r.signaturesInvalides)}`);
  for (const x of r.trous.slice(0, 10))
    lignes.push(
      x.nature === "fichiers"
        ? `  ✗ fichiers manquants au début : ${x.fichier} est postérieur au fichier gardé par la dernière purge (kept_from)`
        : `  ✗ lignes manquantes (${x.nature}) : ${x.hote}/${x.service} écrivain ${x.boot}, n° ${x.de}` +
            `${x.a > x.de ? ` à ${x.a}` : ""} (près de ${x.fichier}:${x.ligne})`,
    );
  if (t.desordres) lignes.push(`  ✗ lignes en désordre ou en double : ${liste(r.desordres)}`);
  if (t.illisibles) lignes.push(`  ✗ lignes illisibles : ${liste(r.illisibles)}`);
  if (t.incoherences) lignes.push(`  ✗ clé ou hôte incohérents pour un écrivain : ${liste(r.incoherences)}`);
  if (t.horsFichier) lignes.push(`  ✗ lignes hors du jour de leur fichier : ${liste(r.horsFichier)}`);
  if (t.v0Tardives) lignes.push(`  ✗ lignes au format v0 après des lignes v1 : ${liste(r.v0Tardives)}`);
  if (t.nonVerifiees)
    lignes.push(`  ⚠ lignes non vérifiées (non signées ou clé inconnue) : ${liste(r.nonVerifiees)}`);
  if (t.doublons)
    lignes.push(
      `  ⚠ lignes reçues deux fois, identiques et signées (rejeu de la file rsyslog) : ${liste(r.doublons)}`,
    );
  for (const f of r.finsIncertaines.slice(0, 10))
    lignes.push(
      `  ⚠ ${f.hote}/${f.service} écrivain ${f.boot} silencieux après ${new Date(f.dernierTs * 1000).toISOString()} ` +
        "sans ligne de fin : arrêt brutal, ou dernières lignes supprimées",
    );
  for (const m of r.motifs.slice(0, 10)) lignes.push(`  ⚠ ${m.texte}`);
  // Motifs d'un statut non vérifié : signatures, puis fin ou début du journal non établis.
  const raisons = [
    ...(t.nonVerifiees || r.valides < r.signees || r.signees === 0
      ? ["signatures absentes ou clé manquante (--key)"]
      : []),
    ...(r.motifs.some((m) => m.nature !== "purge_sans_borne")
      ? ["fin du journal non établie (--to pour une période close)"]
      : []),
    ...(r.motifs.some((m) => m.nature === "purge_sans_borne") ? ["début du journal non établi"] : []),
  ];
  lignes.push(
    r.statut === "intact"
      ? "  ✓ intègre : toutes les lignes signées et valides, aucun trou\n" +
          "  rappel : une vérification locale ne protège pas contre le compte de service, qui peut réécrire et re-signer le journal ; la preuve est la copie centrale"
      : r.statut === "vide"
        ? "  ⚠ rien à vérifier : aucune ligne sur la période"
        : r.statut === "non_verifie"
          ? `  ⚠ NON vérifié : ${raisons.join(" ; ")}`
          : "  ✗ anomalies : intégrité NON établie",
  );
  return lignes.join("\n") + "\n";
}

/** Clé lue pour la vérification : message d'erreur si le fichier manque, est illisible ou trop court. */
function cleVerification(chemin: string): Buffer | string {
  let brute: Buffer;
  try {
    brute = readFileSync(chemin);
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    return code === "ENOENT" ? `clé absente : ${chemin}` : `clé illisible (${String(code)}) : ${chemin}`;
  }
  return (
    lireCleAudit(chemin) ??
    (brute.length ? `clé trop courte (< 32 octets) : ${chemin}` : `clé vide : ${chemin}`)
  );
}

/** `audit verify` : 0 intègre, 1 anomalies, 2 commande ou clé invalide, 3 non vérifié (lignes non signées, clé inconnue, rien à vérifier). */
export async function commandeAudit(
  argv: readonly string[],
  s: Sorties,
  env: NodeJS.ProcessEnv = process.env,
  retenir?: RetenirAudit,
): Promise<number> {
  if (argv[0] !== "verify") {
    s.erreur(USAGE);
    return 2;
  }
  const o = lireOptions(argv.slice(1));
  if (typeof o === "string") {
    s.erreur(`${o}\n${USAGE}`);
    return 2;
  }
  if (o.du !== null && o.au !== null && o.du > o.au) {
    s.erreur(`--from suit --to\n${USAGE}`);
    return 2;
  }
  const dossier = dossierAudit(env, config.DATA_DIR);
  const explicites = o.cles.length > 0;
  const lues = (explicites ? o.cles : [defaultAuditKeyPath(env)]).map((c) => cleVerification(c));
  const erreurs = lues.filter((c): c is string => typeof c === "string");
  if (explicites && erreurs.length) {
    s.erreur(`${erreurs.join("\n")}\n`);
    return 2;
  }
  const cles = lues.filter((c): c is Buffer => typeof c !== "string");
  const r = await verifierJournalAudit({ dossier, du: o.du, au: o.au, cles, hote: o.hote });
  s.sortie(resumeVerification(dossier, r));
  retenir?.({ from: o.du, to: o.au, intact: r.integre, status: r.statut });
  if (r.statut === "anomalies") return 1;
  // Lignes signées sans clé utilisable : la clé par défaut manque ou n'est pas lisible par ce compte.
  if (!cles.length && r.signees > 0) {
    s.erreur(`${erreurs.join("\n")}\nlignes signées sans clé pour les vérifier : --key CHEMIN\n`);
    return 2;
  }
  return r.statut === "intact" ? 0 : 3;
}
