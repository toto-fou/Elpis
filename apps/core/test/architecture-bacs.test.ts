// SPDX-License-Identifier: MIT
/** apps/core/test/architecture-bacs.test.ts — seul l'hôte d'outils pilote Docker et joint les bacs : imports statiques gardés par eslint.config.mjs (core imports only `./shared` entries), ici les imports dynamiques, le client docker et les sockets. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SOURCES = path.join(RACINE, "apps/core/src");
const GUILLEMET = String.raw`[\x22\x27\x60]`;
const NON_GUILLEMET = String.raw`[^\x22\x27\x60]`;
const DYNAMIQUE = new RegExp(
  String.raw`\b(?:import|require)\(\s*${GUILLEMET}(?:@elpis\/(?:sandbox|browser|toolhost)(?:\/${NON_GUILLEMET}*)?|${NON_GUILLEMET}*\bpackages\/(?:sandbox|browser)\/${NON_GUILLEMET}*|${NON_GUILLEMET}*\btoolhost\/${NON_GUILLEMET}*)${GUILLEMET}\s*\)`,
  "gu",
);
/** Only dynamic import allowed: the config-free `./probe` leaf, used by the bubblewrap probe of `./elpis bwrap`. */
const SONDE = {
  fichier: "apps/core/src/exploitation.ts",
  texte: 'const { probe } = await import("@elpis/sandbox/probe");',
};

const fichiers = readdirSync(SOURCES, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".ts"))
  .map((f) => path.relative(RACINE, path.join(SOURCES, f)));
const texte = (f: string): string => readFileSync(path.join(RACINE, f), "utf8");

const FORBIDDEN_LEAVES = [
  "packages/sandbox/src/index.ts",
  "packages/sandbox/src/cli.ts",
  "packages/sandbox/src/docker.ts",
  "packages/sandbox/src/registre.ts",
  "packages/sandbox/src/conteneur.ts",
  "packages/sandbox/src/disponibilite.ts",
  "packages/sandbox/src/chargeur-image.ts",
  "packages/browser/src/index.ts",
  "packages/browser/src/mode.ts",
  "apps/toolhost/src/files/index.ts",
  "apps/toolhost/src/files/relais-git.ts",
  "apps/toolhost/src/files/agent.ts",
];
const STATIC_IMPORT =
  /^(?:import|export)\s+(?!type\b)[^;"']*?\bfrom\s*["']([^"']+)["']|^import\s*["']([^"']+)["']/gmu;

/** Resolves a relative or `@elpis/<pkg>[/<sub>]` specifier to a repository file, or null (third party, node builtin). */
function resolveSpecifier(from: string, spec: string): string | null {
  const probe = (p: string): string | null =>
    [`${p}.ts`, path.join(p, "index.ts")].find((c) => existsSync(path.join(RACINE, c))) ?? null;
  if (spec.startsWith(".")) return probe(path.normalize(path.join(path.dirname(from), spec)));
  const m = /^@elpis\/([\w-]+)(?:\/(.+))?$/u.exec(spec);
  if (m === null) return null;
  const pkg = JSON.parse(readFileSync(path.join(RACINE, "packages", m[1]!, "package.json"), "utf8")) as {
    exports?: Record<string, string>;
  };
  const target = pkg.exports?.[m[2] === undefined ? "." : `./${m[2]}`];
  return target === undefined ? null : path.normalize(path.join("packages", m[1]!, target));
}

/** Every repository file reached from `entry` by static (non type-only) imports. */
function staticClosure(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [entry];
  for (let f = stack.pop(); f !== undefined; f = stack.pop()) {
    if (seen.has(f)) continue;
    seen.add(f);
    for (const m of readFileSync(path.join(RACINE, f), "utf8").matchAll(STATIC_IMPORT)) {
      const next = resolveSpecifier(f, (m[1] ?? m[2])!);
      if (next !== null && !seen.has(next)) stack.push(next);
    }
  }
  return seen;
}

/** The names the core may import from each `./shared` entry: adding one must show up here. */
const SHARED_NAMES: Readonly<Record<string, readonly string[]>> = {
  sandbox: [
    "ACCES_GIT",
    "RelayRefused",
    "DEFAULT_IMAGE",
    "DOMAIN_RE",
    "PLAGES_LOCALES",
    "PLAGES_METADONNEES",
    "PROFILE_ID_RE",
    "RUN_SPEC",
    "AGENT_RUN_DIR",
    "BROWSER_STATES_DIR",
    "WORK_SUBDIR",
    "adressesEpinglables",
    "parseRepoUrl",
    "argsRunPermis",
    "assainirSeuilsDisque",
    "chargerConfigBac",
    "configBacDepuis",
    "diskThresholdsFrom",
    "effectiveImage",
    "gitRuleFrom",
    "networkProfileFrom",
    "domainesEpingles",
    "domainesPerimes",
    "ipv4Canonique",
    "messageSuppression",
    "mettreBacDeCote",
    "netcfgHash",
    "nomMisDeCote",
    "oublierOccupations",
    "profilFiltre",
    "profilParId",
    "protectionsDe",
    "ruleCovers",
    "scopeCovers",
    "profileGitRule",
    "releveHote",
    "remettreBacMisDeCote",
    "resolveurValide",
    "resoudreIpv4",
    "sandboxUsageBytes",
    "serveurGitCanonique",
    "supprimerBacMisDeCote",
    "tailleBac",
    "verifierMontages",
  ],
  browser: [
    "deleteCredentials",
    "deleteSite",
    "deleteSitesBulk",
    "detectSessionUrl",
    "detectSitesFromText",
    "extractPwScreenshotUrl",
    "extractPwVisionCapture",
    "getSiteStats",
    "getTreeJson",
    "listSitesWithStats",
    "markSiteStale",
    "normalizeUrl",
    "pwVerbOf",
    "renderFullDomForPrompt",
    "renderSiteContextual",
    "trackPwSessionOwnership",
    "wipeAll",
  ],
};

describe("Docker et bacs réservés à l'hôte d'outils", () => {
  it("le cœur n'importe dynamiquement des paquets des bacs que leur entrée ./shared (sonde bubblewrap)", () => {
    expect(fichiers.length).toBeGreaterThan(100);
    const vus = fichiers.flatMap((f) => [...texte(f).matchAll(DYNAMIQUE)].map((m) => `${f} : ${m[0]}`));
    expect(vus).toEqual([`${SONDE.fichier} : import("@elpis/sandbox/probe")`]);
    expect(texte(SONDE.fichier)).toContain(SONDE.texte);
  });

  it("le cœur ne lance jamais le client docker ni ne joint un socket de bac ou du démon", () => {
    const motifs = [
      /\b(?:spawn|spawnSync|execFile|execFileSync|exec|execSync|fork)\(\s*["'`][^"'`]*\bdocker\b/u,
      /\bdocker\.sock\b/u,
      /\bDOCKER_HOST\b/u,
      /\bsocketPath\b/u,
      /\.sock["'`]/u,
    ];
    expect(fichiers.filter((f) => motifs.some((m) => m.test(texte(f))))).toEqual([]);
  });

  it("le motif des imports dynamiques voit les formes de contournement, pas un autre paquet", () => {
    const formes = [
      'await import("@elpis/sandbox")',
      "await import(`@elpis/browser`)",
      "require('@elpis/sandbox/agent')",
      'import("@elpis/sandboxes")',
      'import("../../../packages/sandbox/src/cli")',
      'import("../toolhost/src/x")',
      'import("@elpis/toolhost")',
    ].join("\n");
    expect([...formes.matchAll(DYNAMIQUE)].map((m) => m[0])).toEqual([
      'import("@elpis/sandbox")',
      "import(`@elpis/browser`)",
      "require('@elpis/sandbox/agent')",
      'import("../../../packages/sandbox/src/cli")',
      'import("../toolhost/src/x")',
      'import("@elpis/toolhost")',
    ]);
  });

  it.each(["sandbox", "browser"])("%s/shared reaches no Docker-driving module", (pkg) => {
    const reached = [...staticClosure(`packages/${pkg}/src/shared.ts`)];
    expect(reached.filter((f) => FORBIDDEN_LEAVES.includes(f))).toEqual([]);
    expect(reached.length).toBeGreaterThan(1);
  });

  it("the bubblewrap probe leaf loads no configuration, database or security module (their import creates instance folders)", () => {
    const reached = [...staticClosure("packages/sandbox/src/bwrap.ts")];
    expect(reached.filter((f) => /^packages\/(config|db|securite|verrous)\//u.test(f))).toEqual([]);
    expect(reached.filter((f) => FORBIDDEN_LEAVES.includes(f))).toEqual([]);
  });

  it("the import-graph walker does see a forbidden module behind a root import", () => {
    expect(staticClosure("apps/toolhost/src/files/agent.ts")).toContain("packages/sandbox/src/index.ts");
  });

  it.each(["sandbox", "browser"])("%s/shared exposes exactly the pinned names", async (pkg) => {
    const shared = (await import(`@elpis/${pkg}/shared`)) as Record<string, unknown>;
    expect(Object.keys(shared).sort()).toEqual([...SHARED_NAMES[pkg]!].sort());
  });
});
