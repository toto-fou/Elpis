// SPDX-License-Identifier: MIT
/** packages/config/src/report.ts — warns about config.json keys and env variables that fell back: once while they keep failing, by path or name, never the value. */
import { journalDe } from "@elpis/common";

import type { ConfigFallback } from "./config-file-schema";

let failing: ReadonlySet<string> = new Set();
const warnedEnv = new Set<string>();

const lineOf = (f: ConfigFallback): string =>
  `config.json › ${f.path || "(file)"}: ${f.reason}; ${f.restrictive ? "restrictive value" : "default"} used`;

/** Warns about each fallback of this read that did not already fail in the previous one (the live cache re-reads an unchanged file every second). */
export function reportConfigFallbacks(fallbacks: readonly ConfigFallback[]): void {
  const now = new Set(fallbacks.map(lineOf));
  for (const line of now) if (!failing.has(line)) journalDe("config").warn(line);
  failing = now;
}

/** Warns once about an env variable whose text is not of its kind (the variable then does not override config.json). */
export function reportEnvFallback(name: string, reason: string): void {
  if (warnedEnv.has(name)) return;
  warnedEnv.add(name);
  journalDe("config").warn(`env ${name}: ${reason}; not applied`);
}

/** Forgets what was reported, with the other caches (`reinitialiserCaches`). */
export function forgetReportedFallbacks(): void {
  failing = new Set();
  warnedEnv.clear();
}
