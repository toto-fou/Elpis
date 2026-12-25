// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/office/answers.ts — what an Office tool answers: what was done and understood, or a refusal that says what to send, louder when the same call comes again. */
import { createHash } from "node:crypto";

import type { Dict } from "@elpis/common";
import { err, jsonText, ok } from "@elpis/mcp-tools";
import type { Fields, Notes, OfficeError } from "@elpis/office";

/** Remarks told to the model. */
const TOLD = 12;
const REFUSED_MOST = 4096;
/** Refusals that end by themselves: the same call may succeed a moment later. */
const PASSING = new Set(["busy", "concurrent_modification", "sandbox_unavailable", "write_uncertain"]);
/** How many times each call was refused lately: a small model often sends the very same one again. */
const refused = new Map<string, number>();

function timesRefused(call: unknown): number {
  const print = createHash("sha256").update(jsonText(call)).digest("hex");
  const times = (refused.get(print) ?? 0) + 1;
  refused.delete(print);
  refused.set(print, times);
  const [oldest = ""] = refused.keys();
  if (refused.size > REFUSED_MOST) refused.delete(oldest);
  return times;
}

const told = (remarks: readonly string[]): string[] =>
  remarks.length > TOLD ? [...remarks.slice(0, TOLD), `… and ${remarks.length - TOLD} more`] : [...remarks];
const remarksOf = ({ fixes, warnings }: Notes): Fields => ({
  ...(fixes.length > 0 ? { fixes: told(fixes) } : {}),
  ...(warnings.length > 0 ? { warnings: told(warnings) } : {}),
});

export const done = (answer: Fields, notes: Notes): Dict => ok({ ...answer, ...remarksOf(notes) });

/** The refusal of a call; `call` is what makes it the same as another: the conversation, the tool, the arguments. */
export function refusal({ code, message, fix, example }: OfficeError, notes: Notes, call: unknown): Dict {
  const help = { fix: fix ?? null, ...(example === undefined ? {} : { example }), ...remarksOf(notes) };
  const times = PASSING.has(code) ? 1 : timesRefused([code, call]);
  if (times === 1) return err(code, message, help);
  return err(
    "repeated_call",
    `SAME call as before, already refused ${times - 1} time(s) for the same reason: do not send it again unchanged. ${message}`,
    { ...help, next_action: "Change the call as 'fix' says, or tell the user what is missing." },
  );
}
