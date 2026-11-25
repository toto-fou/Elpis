#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/version.mts — version unique du produit : `npm run bump -- X.Y.Z` la recopie partout et coupe le CHANGELOG, `--check` vérifie que tout s'accorde, `--align` réaligne sans couper. */
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = fileURLToPath(new URL("..", import.meta.url));
const FORME = /^\d+\.\d+\.\d+$/;
const NOMBRE = String.raw`(\d+\.\d+\.\d+)`;
const VERROUS = ["package-lock.json", "browser-service/package-lock.json", "tools/demo/package-lock.json"];
/** Fichiers hors npm qui portent la version : un seul motif chacun, capture = la version. */
const TEXTES: readonly (readonly [string, RegExp])[] = [
  ["pyproject.toml", new RegExp(String.raw`^version = "${NOMBRE}"$`, "m")],
  ["rag_app/app.py", new RegExp(String.raw`^VERSION = "${NOMBRE}"$`, "m")],
  ["desktop-agent/elpis_auto/session.py", new RegExp(String.raw`^__version__ = "${NOMBRE}"$`, "m")],
  ["apps/core/src/familles/interface.ts", new RegExp(String.raw`version: "${NOMBRE}"`)],
  ["frontend/src/app/racine/racine.ts", new RegExp(String.raw`version: "${NOMBRE}"`)],
  ["frontend/src/features/admin/config.ts", new RegExp(String.raw`version: "${NOMBRE}"`)],
  ["frontend/src/components/admin/PageGeneral.vue", new RegExp(String.raw`placeholder="${NOMBRE}"`)],
  ["frontend/src/features/auth/auth.ts", new RegExp(String.raw`ou\(a\.version, "${NOMBRE}"\)`)],
];

const TYPES = ["added", "changed", "fixed", "removed", "security"] as const;

type Paquet = { version?: string } & Record<string, unknown>;
type Verrou = { version?: string; packages: Record<string, Paquet> };

const lire = (f: string): string => readFileSync(join(RACINE, f), "utf8");
const ecrire = (f: string, s: string): void => writeFileSync(join(RACINE, f), s);

/** The package.json files that carry the version: the root and the two projects outside the workspaces; internal packages stay at 0.0.0. */
const PACKAGE_FILES = ["package.json", "browser-service/package.json", "tools/demo/package.json"];

const normalise = (s: string): string => s.replace(/\r\n/g, "\n");
type ChangeType = (typeof TYPES)[number];
const headingOf = (t: ChangeType): string => `### ${t[0]!.toUpperCase()}${t.slice(1)}`;

/** Offset of the line `### Type` in `text` (trailing blanks allowed), -1 when absent. */
function headingIndex(text: string, t: ChangeType): number {
  return new RegExp(`^${headingOf(t)}[ \\t]*$`, "m").exec(text)?.index ?? -1;
}

/** Puts each fragment under its `### Type` heading in the section body: in the existing heading, else in its place in the type order. */
export function assembleChangelog(body: string, fragments: Partial<Record<ChangeType, string[]>>): string {
  let text = body.trim() ? `\n${normalise(body).trim()}` : "";
  for (const [n, t] of TYPES.entries()) {
    const bullets = fragments[t];
    if (!bullets?.length) continue;
    const block = bullets.join("\n");
    const i = headingIndex(text, t);
    if (i < 0) {
      const later = TYPES.slice(n + 1)
        .map((u) => headingIndex(text, u))
        .filter((k) => k >= 0)
        .sort((x, y) => x - y)[0];
      if (later === undefined) text += `${text ? "\n\n" : "\n"}${headingOf(t)}\n\n${block}`;
      else text = `${text.slice(0, later)}${headingOf(t)}\n\n${block}\n\n${text.slice(later)}`;
      continue;
    }
    const end = text.indexOf("\n### ", i + 1);
    const cut = end < 0 ? text.length : end;
    text = `${text.slice(0, cut).trimEnd()}\n${block}${end < 0 ? "" : "\n"}${text.slice(cut)}`;
  }
  return text + "\n";
}

/** Problems with `<root>/changes`: only README.md and `<type>/<slug>.md` files starting with "- " and holding no heading line. */
export function fragmentProblems(root: string): string[] {
  const out: string[] = [];
  const dir = join(root, "changes");
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name === "README.md") continue;
    if (!e.isDirectory() || !(TYPES as readonly string[]).includes(e.name)) {
      out.push(`changes/${e.name}: neither README.md nor a type folder (${TYPES.join(", ")})`);
      continue;
    }
    for (const f of readdirSync(join(dir, e.name), { withFileTypes: true })) {
      const where = `changes/${e.name}/${f.name}`;
      if (!f.isFile() || !/^[\w.-]+\.md$/.test(f.name)) out.push(`${where}: not a <slug>.md file`);
      else {
        const text = normalise(readFileSync(join(dir, e.name, f.name), "utf8")).trim();
        if (!text.startsWith("- ")) out.push(`${where}: must start with "- "`);
        else if (/^#/m.test(text)) out.push(`${where}: must not contain a heading line`);
      }
    }
  }
  return out;
}

/** Fragments `changes/<type>/*.md` in name order, line endings normalised; none when the folder is missing. */
export function availableFragments(root: string): {
  files: string[];
  byType: Partial<Record<ChangeType, string[]>>;
} {
  const files: string[] = [];
  const byType: Partial<Record<ChangeType, string[]>> = {};
  for (const t of TYPES) {
    const folder = join(root, "changes", t);
    if (!existsSync(folder)) continue;
    for (const f of readdirSync(folder)
      .filter((n) => n.endsWith(".md"))
      .sort()) {
      files.push(join(folder, f));
      (byType[t] ??= []).push(normalise(readFileSync(join(folder, f), "utf8")).trim());
    }
  }
  return { files, byType };
}

/** Workspace rules: every package is private at 0.0.0, every `@elpis/*` dependency is `"*"` and names a workspace, every lock entry for one is a link. */
export function internalProblems(root: string): string[] {
  const out: string[] = [];
  const dirs = ["packages", "apps"].flatMap((d) =>
    readdirSync(join(root, d), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => `${d}/${e.name}`),
  );
  const found = [...dirs, "frontend"]
    .filter((d) => existsSync(join(root, d, "package.json")))
    .map(
      (d) =>
        [
          d,
          JSON.parse(readFileSync(join(root, d, "package.json"), "utf8")) as Record<string, unknown>,
        ] as const,
    );
  const names = new Set(found.map(([, p]) => p["name"]));
  for (const [d, p] of found) {
    if (p["private"] !== true) out.push(`${d}/package.json: not private`);
    if (p["version"] !== "0.0.0")
      out.push(`${d}/package.json: version ${String(p["version"])} instead of 0.0.0`);
    for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      for (const [dep, spec] of Object.entries((p[field] ?? {}) as Record<string, string>)) {
        if (!dep.startsWith("@elpis/")) continue;
        if (spec !== "*") out.push(`${d}/package.json: ${dep} is "${spec}" instead of "*"`);
        if (!names.has(dep)) out.push(`${d}/package.json: ${dep} is not a workspace`);
      }
    }
  }
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")) as Verrou;
  for (const [k, v] of Object.entries(lock.packages))
    if (k.startsWith("node_modules/@elpis/") && v["link"] !== true)
      out.push(`package-lock.json: ${k} is not a link`);
  return out;
}

/** `a` > `b` en semver X.Y.Z. */
function plusRecente(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x![i] !== y![i]) return x![i]! > y![i]!;
  return false;
}

/** Chaque emplacement et la version qu'il porte (`null` : motif introuvable). */
function releve(): [string, string | null][] {
  const out: [string, string | null][] = [];
  for (const f of PACKAGE_FILES) out.push([f, (JSON.parse(lire(f)) as Paquet).version ?? null]);
  for (const f of VERROUS) {
    const v = JSON.parse(lire(f)) as Verrou;
    out.push([`${f} (root)`, v.version ?? null], [`${f} packages[""]`, v.packages[""]?.version ?? null]);
  }
  for (const [f, motif] of TEXTES) out.push([f, motif.exec(lire(f))?.[1] ?? null]);
  return out;
}

/** Writes `version` at every location: everything is computed and validated before the first file is written. */
function appliquer(version: string): void {
  const writes: [string, string][] = [];
  for (const f of PACKAGE_FILES) {
    const s = lire(f);
    if (!/^(\s*"version": )"[^"]*"/m.test(s)) throw new Error(`${f} : version not found`);
    writes.push([f, s.replace(/^(\s*"version": )"[^"]*"/m, `$1"${version}"`)]);
  }
  for (const f of VERROUS) {
    const v = JSON.parse(lire(f)) as Verrou;
    if (v.version === undefined || v.packages[""]?.version === undefined)
      throw new Error(`${f} : version not found`);
    v.version = version;
    v.packages[""].version = version;
    writes.push([f, JSON.stringify(v, null, 2) + "\n"]);
  }
  for (const [f, motif] of TEXTES) {
    const s = lire(f);
    const m = motif.exec(s);
    if (!m) throw new Error(`${f} : version not found`);
    writes.push([f, s.slice(0, m.index) + m[0].replace(m[1]!, version) + s.slice(m.index + m[0].length)]);
  }
  for (const [f, text] of writes) ecrire(f, text);
}

/** `--check` : tout égal à la racine, et une section du CHANGELOG pour cette version. */
function verifier(): number {
  const attendue = (JSON.parse(lire("package.json")) as Paquet).version ?? "";
  const ecarts = releve().filter(([, v]) => v !== attendue);
  for (const [ou, v] of ecarts) console.error(`${ou} : ${v ?? "introuvable"} au lieu de ${attendue}`);
  const section = new RegExp(String.raw`^## ${attendue.replaceAll(".", "\\.")} — `, "m").test(
    normalise(lire("CHANGELOG.md")),
  );
  const problemes = [...fragmentProblems(RACINE), ...internalProblems(RACINE)];
  for (const p of problemes) console.error(p);
  if (!section) console.error(`CHANGELOG.md : pas de section « ## ${attendue} — »`);
  if (ecarts.length || !section || problemes.length) return 1;
  console.log(`version ${attendue} : ${releve().length} emplacements d'accord`);
  return 0;
}

function principal(args: string[]): number {
  if (args[0] === "--check") return verifier();
  const actuelle = (JSON.parse(lire("package.json")) as Paquet).version ?? "";
  if (args[0] === "--align") {
    appliquer(actuelle);
    return verifier();
  }
  const cible = args[0] ?? "";
  if (!FORME.test(cible)) {
    console.error("usage : npm run bump -- X.Y.Z [--date AAAA-MM-JJ] [--stable] | --check | --align");
    return 2;
  }
  if (!plusRecente(cible, actuelle)) {
    console.error(`${cible} n'est pas plus récente que ${actuelle}`);
    return 2;
  }
  if (Number(cible.split(".")[0]) >= 1 && Number(actuelle.split(".")[0]) < 1 && !args.includes("--stable")) {
    console.error("1.0.0 et au-delà : version stable, décidée par le mainteneur (ajouter --stable)");
    return 2;
  }
  const i = args.indexOf("--date");
  const date = i >= 0 ? (args[i + 1] ?? "") : new Date().toISOString().slice(0, 10);
  const problemes = fragmentProblems(RACINE);
  if (problemes.length) {
    for (const p of problemes) console.error(p);
    return 2;
  }
  const journal = normalise(lire("CHANGELOG.md"));
  const debut = journal.indexOf("\n## Unreleased\n");
  const suite = journal.indexOf("\n## ", debut + 1);
  const end = suite < 0 ? journal.length : suite;
  const body = debut < 0 ? "" : journal.slice(debut + 15, end);
  const { files, byType } = availableFragments(RACINE);
  if (debut < 0 || (!/^(### |- )/m.test(body) && !files.length)) {
    console.error('CHANGELOG.md: the "## Unreleased" section is empty and `changes/` has no fragment');
    return 2;
  }
  appliquer(cible);
  const released = assembleChangelog(body, byType).replace(/^\s+/, "\n");
  ecrire(
    "CHANGELOG.md",
    `${journal.slice(0, debut)}\n## Unreleased\n\n## ${cible} — ${date}\n${released}${journal.slice(end)}`,
  );
  for (const f of files) rmSync(f);
  return verifier();
}

// `import.meta.main` exists from Node 24.2 on: compare the file with the script otherwise.
if (import.meta.main ?? import.meta.filename === realpathSync(process.argv[1]!))
  process.exitCode = principal(process.argv.slice(2));
