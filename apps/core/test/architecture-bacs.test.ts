// SPDX-License-Identifier: MIT
/** apps/core/test/architecture-bacs.test.ts — only the tool host drives Docker and joins the sandboxes: eslint.config.mjs guards the static imports (the core imports only `./shared` entries), this file the dynamic ones, the docker client and the sockets. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SOURCES = path.join(ROOT, "apps/core/src");
const QUOTE = String.raw`[\x22\x27\x60]`;
const NOT_QUOTE = String.raw`[^\x22\x27\x60]`;
const DYNAMIC_IMPORT = new RegExp(
  String.raw`\b(?:import|require)\(\s*${QUOTE}(?:@elpis\/(?:sandbox|browser|toolhost)(?:\/${NOT_QUOTE}*)?|${NOT_QUOTE}*\bpackages\/(?:sandbox|browser)\/${NOT_QUOTE}*|${NOT_QUOTE}*\btoolhost\/${NOT_QUOTE}*)${QUOTE}\s*\)`,
  "gu",
);
const files = readdirSync(SOURCES, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".ts"))
  .map((f) => path.relative(ROOT, path.join(SOURCES, f)));
const textAt = (f: string): string => readFileSync(path.join(ROOT, f), "utf8");

const FORBIDDEN_LEAVES = [
  "packages/sandbox/src/index.ts",
  "packages/sandbox/src/cli.ts",
  "packages/sandbox/src/docker.ts",
  "packages/sandbox/src/registre.ts",
  "packages/sandbox/src/container.ts",
  "packages/sandbox/src/disponibilite.ts",
  "packages/sandbox/src/image-loader.ts",
  "packages/browser/src/index.ts",
  "packages/browser/src/mode.ts",
  "apps/toolhost/src/files/index.ts",
  "apps/toolhost/src/files/git-relay.ts",
  "apps/toolhost/src/files/agent.ts",
];
const STATIC_IMPORT =
  /^(?:import|export)\s+(?!type\b)[^;"']*?\bfrom\s*["']([^"']+)["']|^import\s*["']([^"']+)["']/gmu;

/** Resolves a relative or `@elpis/<pkg>[/<sub>]` specifier to a repository file, or null (third party, node builtin). */
function resolveSpecifier(from: string, spec: string): string | null {
  const probe = (p: string): string | null =>
    [`${p}.ts`, path.join(p, "index.ts")].find((c) => existsSync(path.join(ROOT, c))) ?? null;
  if (spec.startsWith(".")) return probe(path.normalize(path.join(path.dirname(from), spec)));
  const m = /^@elpis\/([\w-]+)(?:\/(.+))?$/u.exec(spec);
  if (m === null) return null;
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "packages", m[1]!, "package.json"), "utf8")) as {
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
    for (const m of readFileSync(path.join(ROOT, f), "utf8").matchAll(STATIC_IMPORT)) {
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
    "PROFILE_ID_RE",
    "RUN_SPEC",
    "AGENT_RUN_DIR",
    "BROWSER_STATES_DIR",
    "CLOSED_MARKER",
    "WORK_SUBDIR",
    "parseRepoUrl",
    "allowedRunArgs",
    "assainirSeuilsDisque",
    "chargerConfigBac",
    "configBacDepuis",
    "diskThresholdsFrom",
    "effectiveImage",
    "egressJudge",
    "gitRuleFrom",
    "networkProfileFrom",
    "ipv4Canonique",
    "messageSuppression",
    "mettreBacDeCote",
    "nomMisDeCote",
    "oublierOccupations",
    "profilParId",
    "protectionsDe",
    "ruleCovers",
    "scopeCovers",
    "profileGitRule",
    "remettreBacMisDeCote",
    "resolveNetworkProfileIdFromSettings",
    "resolveurValide",
    "sandboxUsageBytes",
    "serveurGitCanonique",
    "supprimerBacMisDeCote",
    "tailleBac",
    "checkMounts",
  ],
  browser: [
    "browserJudge",
    "deleteCredentials",
    "deleteSite",
    "deleteSitesBulk",
    "detectSessionUrl",
    "detectSitesFromText",
    "extractPwScreenshotUrl",
    "extractPwVisionCapture",
    "listSitesWithStats",
    "markSiteStale",
    "normalizeUrl",
    "pwVerbOf",
    "renderFullDomForPrompt",
    "renderSiteContextual",
    "siteKnown",
    "trackPwSessionOwnership",
    "wipeAll",
  ],
};

describe("Docker and the sandboxes are the tool host's alone", () => {
  it("the core imports no sandbox package dynamically", () => {
    expect(files.length).toBeGreaterThan(100);
    const seen = files.flatMap((f) => [...textAt(f).matchAll(DYNAMIC_IMPORT)].map((m) => `${f}: ${m[0]}`));
    expect(seen).toEqual([]);
  });

  it("the core never runs the docker client nor joins a socket of a sandbox or of the daemon", () => {
    const patterns = [
      /\b(?:spawn|spawnSync|execFile|execFileSync|exec|execSync|fork)\(\s*["'`][^"'`]*\bdocker\b/u,
      /\bdocker\.sock\b/u,
      /\bDOCKER_HOST\b/u,
      /\bsocketPath\b/u,
      /\.sock["'`]/u,
    ];
    expect(files.filter((f) => patterns.some((m) => m.test(textAt(f))))).toEqual([]);
  });

  it("the pattern of dynamic imports sees the ways around it, not another package", () => {
    const forms = [
      'await import("@elpis/sandbox")',
      "await import(`@elpis/browser`)",
      "require('@elpis/sandbox/agent')",
      'import("@elpis/sandboxes")',
      'import("../../../packages/sandbox/src/cli")',
      'import("../toolhost/src/x")',
      'import("@elpis/toolhost")',
    ].join("\n");
    expect([...forms.matchAll(DYNAMIC_IMPORT)].map((m) => m[0])).toEqual([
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

  it("the import-graph walker does see a forbidden module behind a root import", () => {
    expect(staticClosure("apps/toolhost/src/files/agent.ts")).toContain("packages/sandbox/src/index.ts");
  });

  it.each(["sandbox", "browser"])("%s/shared exposes exactly the pinned names", async (pkg) => {
    const shared = (await import(`@elpis/${pkg}/shared`)) as Record<string, unknown>;
    expect(Object.keys(shared).sort()).toEqual([...SHARED_NAMES[pkg]!].sort());
  });
});
