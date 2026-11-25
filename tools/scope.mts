#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** tools/scope.mts — components touched by a branch: fails when several are touched with no public entry point changed and no label; `--base <ref>` (default origin/main), `--report-only`. */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Paths that belong to no component (generated or tracking files). */
const FREE = [
  /^changes\//,
  /(^|\/)package-lock\.json$/,
  /^eslint-suppressions\.json$/,
  /^\.git-blame-ignore-revs$/,
];
/** Public entry points: changing one is a contract decision, not an accident. */
const PUBLIC_ENTRIES = [
  /^packages\/[^/]+\/(src\/index\.ts|package\.json)$/,
  /^apps\/[^/]+\/src\/[^/]+\/index\.ts$/,
  /^packages\/contracts\/src\//,
];
/** First matching rule wins; its result is the component. */
const RULES: readonly (readonly [RegExp, (m: RegExpExecArray) => string])[] = [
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

/** Component of a path, `null` when the path is free. */
export function componentOf(path: string): string | null {
  if (FREE.some((r) => r.test(path))) return null;
  for (const [r, name] of RULES) {
    const m = r.exec(path);
    if (m) return name(m);
  }
  return "root";
}

/** Touched components and verdict: several components need a changed public entry point or a label. */
export function evaluate(paths: readonly string[], labels: readonly string[]) {
  const components = [...new Set(paths.map(componentOf).filter((c): c is string => c !== null))].sort();
  const publicChanged = paths.some((c) => PUBLIC_ENTRIES.some((r) => r.test(c)));
  const labelled = labels.some((e) => e === "mechanical" || e === "cross-component");
  return { components, publicChanged, labelled, ok: components.length <= 1 || publicChanged || labelled };
}

function main(args: string[]): number {
  const base = args.includes("--base") ? args[args.indexOf("--base") + 1]! : "origin/main";
  const paths = execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  const labels = (process.env["SCOPE_LABELS"] ?? "").split(/[\s,]+/).filter(Boolean);
  const r = evaluate(paths, labels);
  console.log(`components (${r.components.length}): ${r.components.join(", ") || "none"}`);
  if (r.ok) return 0;
  console.error(
    "several components touched with no public entry point changed: add the `mechanical` or `cross-component` label, or split the pull request",
  );
  return args.includes("--report-only") ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2));
