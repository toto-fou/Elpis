#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/scope.mts — components touched by a branch: fails when more than two stay unexplained by a public entry point change or a label; `--base <ref>` (default origin/main), `--head <ref>` (default HEAD), `--report-only` (debug); labels come from env SCOPE_LABELS (JSON array). */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";

import { APPS } from "./features.mts";

/** Unexplained components allowed without a label. */
const THRESHOLD = 2;
/** Paths that belong to no component (generated, tracking, documentation, tests, tooling, CI and root files). */
const FREE = [
  /^changes\//,
  /(^|\/)package-lock\.json$/,
  /^eslint-suppressions\.json$/,
  /^\.git-blame-ignore-revs$/,
  /^docs\//,
  /^(?:tests|tools|\.github)\//,
  /^THIRD_PARTY_LICENSES(?:\/|$)/,
  /^(?!elpis$|install\.sh$)[^/]+$/,
];
/** Test folders that test no single source folder: they belong to their app as a whole. */
const TEST_ONLY = "vecteurs|parite|conformite|interop";
/** Route files of a core feature (`<feature>/routes.ts`, `routes-<x>.ts`, `http-routes.ts`). */
const CORE_ROUTES = /^apps\/core\/src\/(?:[^/]+\/)+(?:routes(?:-[^/]+)?|http-routes)\.ts$/;
/** First matching rule wins; its result is the component. */
const RULES: readonly (readonly [RegExp, (m: RegExpExecArray) => string])[] = [
  [/^packages\/contracts\/src\/rest\/([^/.]+)\.ts$/, (m) => `contracts:${m[1]}`],
  [/^packages\/([^/]+)\//, (m) => m[1]!],
  [/^apps\/frontend\/(?:src\/(?:features|components)|test)\/([^/]+)\/.+/, (m) => `web:${m[1]}`],
  [/^apps\/frontend\//, () => "web:infra"],
  [new RegExp(`^apps/([^/]+)/test/(?:${TEST_ONLY})/.+`), (m) => m[1]!],
  [/^apps\/([^/]+)\/test\/[^/]+$/, (m) => m[1]!],
  [/^apps\/([^/]+)\/(?:src|test)\/([^/]+)\/.+/, (m) => `${m[1]}:${m[2]}`],
  [/^apps\/([^/]+)\//, (m) => `${m[1]}:infra`],
  [/^(?:elpis|install\.sh|deploy\/.*)$/, () => "installer"],
  [/^services\//, () => "services"],
  [/^([^/]+)\//, (m) => m[1]!],
];
/** Public entry points of a package or an app folder (a `package.json` counts only when its name or exports changed). */
const ENTRY = [
  /^packages\/[^/]+\/src\/index\.ts$/,
  /^apps\/[^/]+\/src\/[^/]+\/index\.ts$/,
  /^packages\/contracts\/src\//,
];
const PACKAGE_JSON = /^packages\/[^/]+\/package\.json$/;

/** Component of a path, `null` when the path is free. */
export function componentOf(path: string): string | null {
  if (FREE.some((r) => r.test(path))) return null;
  for (const [r, name] of RULES) {
    const m = r.exec(path);
    if (m) return name(m);
  }
  return "root";
}

const owner = (component: string): string => component.split(":")[0]!;
/** The verdict counts in two ways and keeps the smaller count: the features of one app as one (`core:*` → `core`), or one feature across the apps and the packages as one (`core:chat`, `web:chat` → `chat`). */
const perApp = (c: string): string => (Object.hasOwn(APPS, owner(c)) ? owner(c) : c);
const perFeature = (c: string): string => (c.endsWith(":infra") ? c : c.slice(c.indexOf(":") + 1));

export type Context = {
  /** Packages by owner name (`db`, `core`, `web`...) and the owners they depend on. */
  dependencies?: Readonly<Record<string, readonly string[]>>;
  /** Whether the `name` or `exports` of a `packages/x/package.json` changed. */
  exportsChanged?: (path: string) => boolean;
};

/** Touched components and verdict: a component is explained by its own public entry change or by depending on a changed one; up to two unexplained components are fine, counted per app or per feature, whichever is smaller. */
export function evaluate(paths: readonly string[], labels: readonly string[], ctx: Context = {}) {
  const touched = new Set(paths.map(componentOf).filter((c): c is string => c !== null));
  // A bare app component (top-level tests) is absorbed by the folders of the same app.
  const components = [...touched]
    .filter((c) => c.includes(":") || ![...touched].some((o) => o.startsWith(`${c}:`)))
    .sort();
  const changed = new Set(
    paths
      .filter(
        (p) => ENTRY.some((r) => r.test(p)) || (PACKAGE_JSON.test(p) && (ctx.exportsChanged?.(p) ?? true)),
      )
      .map(componentOf)
      .filter((c): c is string => c !== null),
  );
  // A contract change explains the core features whose route files it touches, not their neighbours.
  const routed = new Set(
    paths
      .filter((p) => CORE_ROUTES.test(p))
      .map(componentOf)
      .filter((c): c is string => c !== null),
  );
  const explains = (from: string, c: string): boolean => {
    if (from === c) return true;
    if (owner(from) === "contracts") return routed.has(c) || owner(c) === "web";
    if (from.includes(":") && owner(from) === owner(c)) return true;
    return ctx.dependencies?.[owner(c)]?.includes(owner(from)) ?? false;
  };
  const unexplained = components.filter((c) => ![...changed].some((from) => explains(from, c)));
  const groups = [perApp, perFeature]
    .map((view) => [...new Set(unexplained.map(view))].sort())
    .reduce((a, b) => (b.length < a.length ? b : a));
  const labelled = labels.some((l) => l === "mechanical" || l === "cross-component");
  return { components, unexplained, labelled, groups, ok: groups.length <= THRESHOLD || labelled };
}

const git = (...args: string[]): string =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 26 });
/** JSON file at `rev`; `null` only when the file does not exist there, any other git error is thrown. */
export function jsonAt(rev: string, path: string, run = git): Record<string, unknown> | null {
  let text: string;
  try {
    text = run("show", `${rev}:${path}`);
  } catch (e) {
    const stderr = String((e as { stderr?: unknown }).stderr ?? "");
    if (/does not exist in|exists on disk, but not in/.test(stderr)) return null;
    throw e;
  }
  return JSON.parse(text) as Record<string, unknown>;
}

/** Workspace dependencies read at `head`, by owner name. */
function workspaceDependencies(head: string): Record<string, string[]> {
  const files = git("ls-tree", "-r", "--name-only", "-z", head, "--", "packages", "apps")
    .split("\0")
    .filter((f) => /^(?:packages|apps)\/[^/]+\/package\.json$/.test(f));
  const out: Record<string, string[]> = {};
  for (const f of files) {
    const p = jsonAt(head, f) ?? {};
    const name = (id: string): string => (id === "@elpis/web" ? "web" : id.replace("@elpis/", ""));
    out[name(String(p["name"]))] = Object.keys({
      ...(p["dependencies"] as object),
      ...(p["devDependencies"] as object),
    })
      .filter((d) => d.startsWith("@elpis/"))
      .map(name);
  }
  return out;
}

function main(args: string[]): number {
  const option = (name: string, fallback: string): string =>
    args.includes(name) ? args[args.indexOf(name) + 1]! : fallback;
  const [base, head] = [option("--base", "origin/main"), option("--head", "HEAD")];
  try {
    const paths = git("diff", "--name-only", "-z", "--no-renames", `${base}...${head}`)
      .split("\0")
      .filter(Boolean);
    const labels = JSON.parse(process.env["SCOPE_LABELS"] || "[]") as string[];
    const exportsChanged = (path: string): boolean => {
      const [before, after] = [jsonAt(base, path), jsonAt(head, path)];
      return (
        !before ||
        !after ||
        before["name"] !== after["name"] ||
        JSON.stringify(before["exports"]) !== JSON.stringify(after["exports"])
      );
    };
    const r = evaluate(paths, labels, { dependencies: workspaceDependencies(head), exportsChanged });
    console.log(`components (${r.components.length}): ${r.components.join(", ") || "none"}`);
    if (r.ok) return 0;
    console.error(
      `unexplained by a public entry point change (${r.groups.length} groups, at most ${THRESHOLD}): ${r.unexplained.join(", ")}`,
    );
    console.error("add the `mechanical` or `cross-component` label, or split the pull request");
    return args.includes("--report-only") ? 0 : 1;
  } catch (e) {
    console.error(`scope check failed: ${e instanceof Error ? e.message : String(e)}`);
    return args.includes("--report-only") ? 0 : 1;
  }
}

// `import.meta.main` exists from Node 24.2 on: compare the file with the script otherwise.
if (import.meta.main ?? import.meta.filename === realpathSync(process.argv[1]!))
  process.exitCode = main(process.argv.slice(2));
