// SPDX-License-Identifier: MIT
/** apps/core/src/loop/call-arguments.ts — the few fields of a call's decoded arguments the loop reads to decide something of its own (an event for the interface, loop detection); the tool validates its arguments, the loop never does. */
import { boolean } from "@elpis/mcp-tools";
import type { Dict } from "@elpis/common";

const FLAG = boolean();

/** `args[key]` when it is text, else `null`. */
export function textArg(args: Dict, key: string): string | null {
  const v = Object.hasOwn(args, key) ? args[key] : undefined;
  return typeof v === "string" ? v : null;
}

/** A flag as the tools read it (a JSON boolean, 0 or 1, or a word `1 t y on yes true` / `0 f n no off false` in any case); anything else, which the tool refuses, reads false. */
export function flagArg(args: Dict, key: string): boolean {
  const r = FLAG.safeParse(Object.hasOwn(args, key) ? args[key] : undefined);
  return r.success && r.data;
}

/** An argument as the text loop detection compares: text as written, a number or boolean in JSON form, anything else as JSON text. */
export function comparableText(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "bigint") return String(v);
  return JSON.stringify(v) ?? "";
}
