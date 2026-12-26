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
  "usage: ./elpis audit verify [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--key PATH]… [--host NAME]\n";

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
    if (value === undefined) return `option without a value: ${name}`;
    if (name === "--from" || name === "--to") {
      if (!AUDIT_DAY.test(value)) return `date expected as YYYY-MM-DD: ${value}`;
      o[name === "--from" ? "du" : "au"] = value;
    } else if (name === "--key") o.cles.push(value);
    else if (name === "--host") o.hote = value;
    else return `unknown option: ${name}`;
  }
  return o;
}

/** Where lines are missing, in the summary. */
const GAP_PLACES = { debut: "start", milieu: "middle", fin: "end", ecrivain: "writer" } as const;

const listLines = (l: readonly { fichier: string; ligne: number }[]): string =>
  l
    .slice(0, 10)
    .map((x) => `${x.fichier}:${x.ligne}`)
    .join(", ") + (l.length > 10 ? `, … (${l.length})` : "");

/** Readable summary of a verification (one line per aspect, then the anomalies). */
function verificationSummary(dir: string, r: ResultatVerificationAudit): string {
  const n = (x: number): string => x.toLocaleString("en-US");
  const t = r.totaux;
  const period = r.fichiers.length
    ? `from ${r.fichiers[0]?.slice(6, 16)} to ${r.fichiers.at(-1)?.slice(6, 16)}`
    : "no file";
  const withoutStop = r.ecrivains.filter((e) => !e.arretPropre).length;
  const lines = [
    `Security log: ${dir} (${n(r.fichiers.length)} file(s), ${period})`,
    `  lines: ${n(r.lignes)}${r.v0 ? ` (of which ${n(r.v0)} in v0 format)` : ""}`,
    `  signatures: ${n(r.valides)} valid, ${n(t.signaturesInvalides)} invalid, ${n(r.cleInconnue)} ` +
      `with an unknown key, ${n(r.sansSignature)} without signature`,
    `  continuity: ${n(t.trous)} gap(s), ${n(t.desordres)} out of order, ${n(t.illisibles)} ` +
      `unreadable, ${n(t.horsFichier)} outside their file`,
    `  writers: ${n(r.ecrivains.length)}${withoutStop ? ` (${n(withoutStop)} without a clean stop: still active or stopped abruptly)` : ""}`,
  ];
  if (t.signaturesInvalides) lines.push(`  ✗ invalid signatures: ${listLines(r.signaturesInvalides)}`);
  for (const x of r.trous.slice(0, 10))
    lines.push(
      x.nature === "fichiers"
        ? `  ✗ files missing at the start: ${x.fichier} is later than the file kept by the last purge (kept_from)`
        : `  ✗ missing lines (${GAP_PLACES[x.nature]}): ${x.hote}/${x.service} writer ${x.boot}, no. ${x.de}${x.a > x.de ? ` to ${x.a}` : ""} ` +
            `(near ${x.fichier}:${x.ligne})`,
    );
  if (t.desordres) lines.push(`  ✗ lines out of order or duplicated: ${listLines(r.desordres)}`);
  if (t.illisibles) lines.push(`  ✗ unreadable lines: ${listLines(r.illisibles)}`);
  if (t.incoherences) lines.push(`  ✗ inconsistent key or host for a writer: ${listLines(r.incoherences)}`);
  if (t.horsFichier) lines.push(`  ✗ lines outside the day of their file: ${listLines(r.horsFichier)}`);
  if (t.v0Tardives) lines.push(`  ✗ lines in v0 format after v1 lines: ${listLines(r.v0Tardives)}`);
  if (t.nonVerifiees)
    lines.push(`  ⚠ lines not verified (unsigned or unknown key): ${listLines(r.nonVerifiees)}`);
  if (t.doublons)
    lines.push(
      `  ⚠ lines received twice, identical and signed (rsyslog queue replay): ${listLines(r.doublons)}`,
    );
  for (const f of r.finsIncertaines.slice(0, 10))
    lines.push(
      `  ⚠ ${f.hote}/${f.service} writer ${f.boot} silent after ` +
        `${new Date(f.dernierTs * 1000).toISOString()} without an end line: abrupt stop, or last lines ` +
        "deleted",
    );
  for (const m of r.motifs.slice(0, 10)) lines.push(`  ⚠ ${m.texte}`);
  // Reasons of an unverified status: signatures, then end or start of the log not established.
  const reasons = [
    ...(t.nonVerifiees || r.valides < r.signees || r.signees === 0
      ? ["signatures absent or key missing (--key)"]
      : []),
    ...(r.motifs.some((m) => m.nature !== "purge_sans_borne")
      ? ["end of the log not established (--to for a closed period)"]
      : []),
    ...(r.motifs.some((m) => m.nature === "purge_sans_borne") ? ["start of the log not established"] : []),
  ];
  lines.push(
    r.statut === "intact"
      ? "  ✓ intact: every line signed and valid, no gap\n  note: a local check does not protect against " +
          "the service account, which can rewrite and re-sign the log; the proof is the central copy"
      : r.statut === "vide"
        ? "  ⚠ nothing to verify: no line in the period"
        : r.statut === "non_verifie"
          ? `  ⚠ NOT verified: ${reasons.join(" ; ")}`
          : "  ✗ anomalies: integrity NOT established",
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
    return code === "ENOENT" ? `key missing: ${filePath}` : `key unreadable (${String(code)}): ${filePath}`;
  }
  return (
    readAuditKey(filePath) ??
    (raw.length ? `key too short (< 32 bytes): ${filePath}` : `empty key: ${filePath}`)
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
    s.erreur(`${errors.join("\n")}\nsigned lines without a key to verify them: --key PATH\n`);
    return 2;
  }
  return r.statut === "intact" ? 0 : 3;
}
