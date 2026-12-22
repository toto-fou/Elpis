// SPDX-License-Identifier: MIT
/** packages/config/src/report.ts — warns about config.json keys and env variables that fell back: once while they keep failing, by path or name, never the value. */
import { journalDe } from "@elpis/common";

import { RETIRED_PATH_KEYS } from "./config-file-schema";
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

/** `written`, a data folder path its retired config.json key holds while `variable` is unset (`RETIRED_PATH_KEYS`): warned once unless it is the default. */
export function retiredPath<T extends string | null>(variable: string, written: T): T {
  const entry = RETIRED_PATH_KEYS.find(([, v]) => v === variable);
  if (written === null || entry === undefined || written === entry[2] || warnedEnv.has(entry[0]))
    return written;
  warnedEnv.add(entry[0]);
  journalDe("config").warn(
    `config.json › ${entry[0]}: read until 0.5.0 only; write ${variable} in .env (./elpis configure moves it)`,
  );
  return written;
}

/** Forgets what was reported, with the other caches (`reinitialiserCaches`). */
export function forgetReportedFallbacks(): void {
  failing = new Set();
  warnedEnv.clear();
}
