// SPDX-License-Identifier: MIT
/** apps/toolhost/scripts/construire.ts — production bundle of the tool host (dist/main.mjs, program of the proxy's container dist/egress.mjs, threads dist/pixels.mjs with its WebAssembly codecs, dist/calcul-fil.mjs and dist/office-thread.mjs): packages shipped under an accepted licence, texts in THIRD_PARTY_LICENSES/npm-toolhost.txt (written by `npm run licences`), native modules (better-sqlite3, node-pty) copied beside it for the target. */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { build } from "esbuild";
import type { Metafile } from "esbuild";

import {
  CIBLES,
  codecWebp,
  COMPILES_DANS,
  copierCodecsWebp,
  copierNatif,
  dossierPaquet,
  licenceConforme,
  licencesLivrees,
  lirePaquet,
  NATIFS,
  RACINE,
} from "../../core/scripts/construire";
import type { PaquetLivre } from "../../core/scripts/construire";
import { empreinteSources } from "@elpis/common/empreinte";
// The corrections to reamkit, where the packages were installed without their scripts.
import "../../../tools/patch-reamkit.mjs";

const HOST = path.join(RACINE, "apps", "toolhost");
const REPOSITORY_LICENSES = path.join(RACINE, "THIRD_PARTY_LICENSES", "npm-toolhost.txt");
const NOTICES = path.join(RACINE, "THIRD_PARTY_NOTICES.md");
const TABLE_START = "<!-- npm-toolhost: table written by `npm run licences`, do not edit by hand -->";
const TABLE_END = "<!-- /npm-toolhost -->";
const BUILD_FILES = [
  "package.json",
  "package-lock.json",
  "tsconfig.base.json",
  "apps/core/scripts/construire.ts",
  "apps/toolhost/scripts/construire.ts",
  "tools/patch-reamkit.mts",
];
/** Optional modules of ws and pg, never shipped (they fall back to JavaScript). */
const OPTIONAL = ["bufferutil", "utf-8-validate", "pg-native"];
/** Native modules of the host: those of the core (database) and node-pty (terminal), with what is compiled into their binary. */
const HOST_NATIVES = [...NATIFS, "node-pty"];
const COMPILED_INTO: Readonly<Record<string, readonly string[]>> = {
  ...COMPILES_DANS,
  "node-pty": ["node-addon-api"],
};
const LICENSE_NAMES = /^(licen[cs]e|copying)([-._].*)?$/i;
/** Target of the building machine: node-pty publishes no Linux binary, `npm ci` compiles it for this machine only. */
export const LOCAL_TARGET = `${process.platform}-${process.arch}`;
const RULE = "=".repeat(78);

export type HostPackage = PaquetLivre;

export interface HostBuild {
  output: string;
  fingerprint: string;
  sources: string[];
  packages: HostPackage[];
}

/** npm packages with code written in the bundle (bytes > 0), plus the native modules copied beside it and what is compiled into them, read like those of the core (licence, texts). */
export function bundledPackages(meta: Metafile): HostPackage[] {
  const folders = new Set<string>();
  for (const output of Object.values(meta.outputs))
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      const d = bytesInOutput > 0 ? dossierPaquet(input) : null;
      if (d) folders.add(path.resolve(RACINE, d));
    }
  const resolver = createRequire(path.join(HOST, "package.json"));
  for (const name of HOST_NATIVES) {
    const native = path.dirname(resolver.resolve(`${name}/package.json`));
    folders.add(native);
    const fromNative = createRequire(path.join(native, "package.json"));
    for (const compiled of COMPILED_INTO[name] ?? [])
      folders.add(path.dirname(fromNative.resolve(`${compiled}/package.json`)));
  }
  const packages = new Map<string, HostPackage>();
  for (const d of folders) {
    const p = lirePaquet(d);
    packages.set(`${p.nom}@${p.version}`, p);
  }
  return [...packages.values()].sort((a, b) => (a.nom < b.nom ? -1 : a.nom > b.nom ? 1 : 0));
}

/** node-pty beside the bundle: package.json, licence, JavaScript (`lib/`) and `prebuilds/<target>/pty.node`, taken from the prebuilds of the package or, for the machine's own target, from its compilation by `npm ci` (`build/Release`). */
function copyNodePty(output: string, targets: readonly string[]): void {
  const source = path.dirname(
    createRequire(path.join(HOST, "package.json")).resolve("node-pty/package.json"),
  );
  const dest = path.join(output, "node_modules", "node-pty");
  mkdirSync(dest, { recursive: true });
  for (const f of ["package.json", ...readdirSync(source).filter((n) => LICENSE_NAMES.test(n))])
    cpSync(path.join(source, f), path.join(dest, f));
  cpSync(path.join(source, "lib"), path.join(dest, "lib"), { recursive: true });
  for (const target of targets) {
    const binary = [
      path.join(source, "prebuilds", target, "pty.node"),
      ...(target === LOCAL_TARGET ? [path.join(source, "build", "Release", "pty.node")] : []),
    ].find((f) => existsSync(f));
    if (binary === undefined)
      throw new Error(
        `node-pty: no prebuilt binary for ${target} (build the bundle on a ${target} machine: npm ci ` +
          "compiles node-pty there)",
      );
    mkdirSync(path.join(dest, "prebuilds", target), { recursive: true });
    cpSync(binary, path.join(dest, "prebuilds", target, "pty.node"));
  }
}

/** THIRD_PARTY_LICENSES/npm-toolhost.txt: licence text of each package in the bundle of the host. */
export function repositoryLicenses(packages: readonly HostPackage[]): string {
  const blocks = packages.map(
    (p) => `${RULE}\n${p.nom} ${p.version} — ${p.licence}\n${RULE}\n\n${p.textes.join("\n\n")}\n`,
  );
  return (
    "npm packages bundled in the Elpis TypeScript tool host (apps/toolhost/dist): license text of each.\n" +
    "Generated by `npm run licences`; do not edit by hand.\n\n" +
    blocks.join("\n")
  );
}

/** Markdown table of the host's packages, between its marks in THIRD_PARTY_NOTICES.md. */
export function hostLicenseTable(packages: readonly HostPackage[]): string {
  const rows = packages.map((p) => `| ${p.nom} | ${p.version} | ${p.licence} |`);
  return [TABLE_START, "", "| Package | Version | License |", "|---|---|---|", ...rows, "", TABLE_END].join(
    "\n",
  );
}

/** The host's section as it stands in THIRD_PARTY_NOTICES.md (empty when the marks are missing). */
export function hostTableIn(text: string): string {
  const start = text.indexOf(TABLE_START);
  const end = text.indexOf(TABLE_END);
  return start >= 0 && end > start ? text.slice(start, end + TABLE_END.length) : "";
}

/** `--licences`: rewrites THIRD_PARTY_LICENSES/npm-toolhost.txt and the host's table in THIRD_PARTY_NOTICES.md. */
export function writeHostLicenses(packages: readonly HostPackage[]): void {
  writeFileSync(REPOSITORY_LICENSES, repositoryLicenses(packages));
  const notices = readFileSync(NOTICES, "utf-8");
  const current = hostTableIn(notices);
  if (!current) throw new Error(`markers ${TABLE_START} … ${TABLE_END} missing from THIRD_PARTY_NOTICES.md`);
  writeFileSync(
    NOTICES,
    notices.replace(current, () => hostLicenseTable(packages)),
  );
}

/** Blocks of THIRD_PARTY_LICENSES/npm-core.txt by `name version`: a title between two rules opens a block (a licence text may contain a rule). */
export function licenseBlocks(text: string): Map<string, string> {
  const blocks = new Map<string, string>();
  const starts = [...text.matchAll(new RegExp(`^${RULE}\\n([^\\n]+ — [^\\n]*)\\n${RULE}\\n`, "gmu"))];
  starts.forEach((m, i) => {
    const key = (m[1] ?? "").split(" — ")[0] ?? "";
    blocks.set(key, text.slice(m.index, starts[i + 1]?.index ?? text.length));
  });
  return blocks;
}

/** Accepted licence and text already in the repository (`npm run licences` puts it there); `write`: texts read from the packages themselves. */
export function hostLicenses(
  packages: readonly HostPackage[],
  allowed: readonly string[],
  write = false,
): string {
  const refused = packages.filter((p) => !p.licence || !licenceConforme(p.licence, allowed));
  if (refused.length)
    throw new Error(`license outside the policy: ${refused.map((p) => `${p.nom}@${p.version}`).join(", ")}`);
  if (write) return repositoryLicenses(packages);
  const blocks = licenseBlocks(
    existsSync(REPOSITORY_LICENSES) ? readFileSync(REPOSITORY_LICENSES, "utf-8") : "",
  );
  const missing = packages.filter((p) => !blocks.has(`${p.nom} ${p.version}`));
  if (missing.length)
    throw new Error(
      "packages missing from THIRD_PARTY_LICENSES/npm-toolhost.txt (run npm run licences): " +
        `${missing.map((p) => `${p.nom}@${p.version}`).join(", ")}`,
    );
  return (
    "npm packages bundled in the Elpis TypeScript tool host (apps/toolhost/dist): license text of each.\n" +
    "Generated by apps/toolhost/scripts/construire.ts from THIRD_PARTY_LICENSES/npm-toolhost.txt; do not edit by hand.\n\n" +
    packages.map((p) => blocks.get(`${p.nom} ${p.version}`)).join("")
  );
}

/** Builds in a neighbouring folder, then replaces `output` at once: a failure leaves the previous bundle intact. */
export async function buildHost(
  output: string,
  options: { licenses?: readonly string[]; writeLicenses?: boolean; targets?: readonly string[] } = {},
): Promise<HostBuild> {
  const targets = options.targets ?? [LOCAL_TARGET];
  const unknown = targets.filter((c) => !CIBLES.includes(c));
  if (unknown.length || !targets.length)
    throw new Error(`targets: ${CIBLES.join(", ")} (received: ${targets.join(", ")})`);
  const temporary = `${output}.construction-${process.pid}`;
  rmSync(temporary, { recursive: true, force: true });
  try {
    const result = await build({
      absWorkingDir: RACINE,
      entryPoints: {
        main: path.join(HOST, "src", "main.ts"),
        pixels: path.join(RACINE, "packages", "images", "src", "pixels.ts"),
        "calcul-fil": path.join(HOST, "src", "files", "calcul-fil.ts"),
        egress: path.join(RACINE, "packages", "sandbox", "src", "egress-main.ts"),
        "office-thread": path.join(HOST, "src", "office", "engine", "thread.ts"),
      },
      outdir: temporary,
      outExtension: { ".js": ".mjs" },
      bundle: true,
      platform: "node",
      target: "node24",
      format: "esm",
      charset: "utf8",
      external: [...HOST_NATIVES, ...OPTIONAL],
      banner: {
        js: 'import { createRequire as __elpisRequire } from "node:module"; const require = __elpisRequire(import.meta.url);',
      },
      sourcemap: "linked",
      sourcesContent: false,
      metafile: true,
      logLevel: "warning",
    });
    copierCodecsWebp(temporary);
    const packages = [...bundledPackages(result.metafile), codecWebp()];
    writeFileSync(
      path.join(temporary, "LICENCES-TIERS.txt"),
      hostLicenses(packages, options.licenses ?? licencesLivrees(), options.writeLicenses ?? false),
    );
    for (const name of NATIFS) copierNatif(name, temporary, targets);
    copyNodePty(temporary, targets);
    const sources = new Set(BUILD_FILES);
    for (const input of Object.keys(result.metafile.inputs)) {
      if (input.includes("node_modules/") || !existsSync(path.join(RACINE, input))) continue;
      sources.add(input);
      const workspace = /^((?:apps|packages)\/[^/]+)\//.exec(input)?.[1];
      if (workspace) sources.add(`${workspace}/package.json`);
    }
    const list = [...sources].sort();
    const fingerprint = empreinteSources(RACINE, list);
    const version = (
      JSON.parse(readFileSync(path.join(RACINE, "package.json"), "utf-8")) as { version: string }
    ).version;
    writeFileSync(
      path.join(temporary, "construction.json"),
      JSON.stringify({ version, empreinte: fingerprint, cibles: [...targets], sources: list }, null, 2) +
        "\n",
    );
    const previous = `${output}.ancien-${process.pid}`;
    if (existsSync(output)) renameSync(output, previous);
    try {
      renameSync(temporary, output);
    } catch (e) {
      if (existsSync(previous)) renameSync(previous, output);
      throw e;
    }
    rmSync(previous, { recursive: true, force: true });
    return { output: output, fingerprint: fingerprint, sources: list, packages: packages };
  } catch (e) {
    rmSync(temporary, { recursive: true, force: true });
    throw e;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const argv = process.argv.slice(2);
  let output = path.join(HOST, "dist");
  const targets: string[] = [];
  let licenses = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--licences") licenses = true;
    else if (argv[i] === "--sortie" && argv[i + 1]) output = path.resolve(argv[(i += 1)] ?? "");
    else if (argv[i] === "--cible" && argv[i + 1]) targets.push(argv[(i += 1)] ?? "");
    else
      throw new Error(`usage: construire.ts [--sortie FOLDER] [--cible ${CIBLES.join("|")}]… [--licences]`);
  }
  const done = await buildHost(output, {
    writeLicenses: licenses,
    ...(targets.length ? { targets: targets } : {}),
  });
  if (licenses) writeHostLicenses(done.packages);
  process.stdout.write(
    `tool host built in ${path.relative(RACINE, done.output) || done.output}: ${done.packages.length} ` +
      `npm packages shipped, targets ${(targets.length ? targets : [LOCAL_TARGET]).join(", ")}, ` +
      `fingerprint ${done.fingerprint.slice(0, 12)}${licenses ? "; licenses of the repository rewritten" : ""}\n`,
  );
}
