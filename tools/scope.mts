#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/scope.mts — composants touchés par une branche : sort en échec si plusieurs, sans point d'entrée public ni étiquette ; `--base <réf>` (défaut origin/main), `--report-only`. */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Chemins sans composant (générés, listes de suivi). */
const LIBRES = [
  /^changes\//,
  /(^|\/)package-lock\.json$/,
  /^eslint-suppressions\.json$/,
  /^\.git-blame-ignore-revs$/,
];
/** Points d'entrée publics : changer l'un d'eux est une décision de contrat, pas un accident. */
const PUBLICS = [
  /^packages\/[^/]+\/(src\/index\.ts|package\.json)$/,
  /^apps\/[^/]+\/src\/[^/]+\/index\.ts$/,
  /^packages\/contracts\/src\//,
];
/** Première règle qui correspond ; le résultat est le composant. */
const REGLES: readonly (readonly [RegExp, (m: RegExpExecArray) => string])[] = [
  [/^packages\/contracts\/src\/rest\/([^/.]+)\.ts$/, (m) => `contracts:${m[1]}`],
  [/^packages\/([^/]+)\//, (m) => m[1]!],
  [/^apps\/core\/src\/familles\//, () => "core:routes"],
  [/^apps\/([^/]+)\/(?:src|test)\/([^/]+)\/.+/, (m) => `${m[1]}:${m[2]}`],
  [/^apps\/([^/]+)\//, (m) => `${m[1]}:infra`],
  [/^frontend\/(?:src\/(?:features|components)|test)\/([^/]+)\/.+/, (m) => `web:${m[1]}`],
  [/^frontend\//, () => "web:infra"],
  [/^(?:elpis|install\.sh|deploy\/.*)$/, () => "installer"],
  [/^(?:docs\/.*|[^/]+\.md)$/, () => "docs"],
  [/^([^/]+)\//, (m) => m[1]!],
];

/** Composant d'un chemin, `null` s'il est libre. */
export function composant(chemin: string): string | null {
  if (LIBRES.some((r) => r.test(chemin))) return null;
  for (const [r, nom] of REGLES) {
    const m = r.exec(chemin);
    if (m) return nom(m);
  }
  return "racine";
}

/** Composants touchés et verdict : plusieurs composants exigent un point d'entrée public changé ou une étiquette. */
export function evaluer(chemins: readonly string[], etiquettes: readonly string[]) {
  const composants = [...new Set(chemins.map(composant).filter((c): c is string => c !== null))].sort();
  const publicChange = chemins.some((c) => PUBLICS.some((r) => r.test(c)));
  const etiquete = etiquettes.some((e) => e === "mechanical" || e === "cross-component");
  return { composants, publicChange, etiquete, ok: composants.length <= 1 || publicChange || etiquete };
}

function principal(args: string[]): number {
  const base = args.includes("--base") ? args[args.indexOf("--base") + 1]! : "origin/main";
  const chemins = execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  const etiquettes = (process.env["SCOPE_LABELS"] ?? "").split(/[\s,]+/).filter(Boolean);
  const r = evaluer(chemins, etiquettes);
  console.log(`composants (${r.composants.length}) : ${r.composants.join(", ") || "aucun"}`);
  if (r.ok) return 0;
  console.error(
    "plusieurs composants sans point d'entrée public modifié : ajouter l'étiquette `mechanical` ou `cross-component`, ou scinder la PR",
  );
  return args.includes("--report-only") ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = principal(process.argv.slice(2));
