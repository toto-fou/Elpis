// SPDX-License-Identifier: MIT
/** packages/config/src/env.ts — environment variables read as text, integer, decimal or boolean: unset or blank does not override config.json, other text of the wrong kind is warned once and does not either. */
import { decimalFromText, integerFromText } from "@elpis/common";

import type { Env } from "./brut";
import { booleanFromText, isUnset } from "./config-file-schema";
import { reportEnvFallback } from "./report";

function read<T>(
  env: Env,
  name: string,
  parse: (text: string) => T | undefined,
  reason: string,
): T | undefined {
  const text = env[name];
  if (text === undefined || isUnset(text)) return undefined;
  const value = parse(text);
  if (value === undefined) reportEnvFallback(name, reason);
  return value;
}

/** The variable's text as written, or undefined when unset or blank. */
export function envText(env: Env, name: string): string | undefined {
  const text = env[name];
  return text === undefined || isUnset(text) ? undefined : text;
}

export function envInt(env: Env, name: string): number | undefined {
  return read(env, name, integerFromText, "expected an integer");
}

export function envFloat(env: Env, name: string): number | undefined {
  return read(env, name, decimalFromText, "expected a number");
}

/** `1 true yes oui o on` / `0 false no non n off`, trimmed and in any case (the words of config.json booleans). */
export function envFlag(env: Env, name: string): boolean | undefined {
  return read(env, name, booleanFromText, "expected a boolean");
}
