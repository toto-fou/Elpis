// SPDX-License-Identifier: MIT
/** apps/core/src/loop/call-arguments.ts — the few fields of a call's decoded arguments the loop reads to decide something of its own (an event for the interface, loop detection); the tool validates its arguments, the loop never does. */
import { boolean, parseToolArguments } from "@elpis/mcp-tools";
import type { Dict } from "@elpis/common";
import { z } from "zod";

const FLAG = z.object({ flag: boolean().default(false) });

/** `args[key]` when it is text, else `null`. */
export function textArg(args: Dict, key: string): string | null {
  const v = Object.hasOwn(args, key) ? args[key] : undefined;
  return typeof v === "string" ? v : null;
}

/** A flag read through the boundary the tools use (decoded values normalised, then `boolean()`): absent, or a value the tool refuses, reads false. */
export function flagArg(args: Dict, key: string): boolean {
  const r = parseToolArguments("flag", FLAG, Object.hasOwn(args, key) ? { flag: args[key] } : {});
  return r.ok && r.value.flag;
}
