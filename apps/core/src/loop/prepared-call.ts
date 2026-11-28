// SPDX-License-Identifier: MIT
/** apps/core/src/loop/prepared-call.ts — a tool call of the model, ready to run: what dispatch builds, execution runs, the run record keeps for an interrupted batch and the canonical work messages read. */
import type { Dict } from "@elpis/common";

/** The id, name and arguments are as the model sent them; `meta` is the identity a local tool receives outside its arguments. */
export type PreparedCall = {
  readonly call_id: string;
  readonly tool_name: string;
  readonly final_args: Dict;
  readonly meta: Dict | null;
  /** Why the arguments could not be read; the call is then not run. */
  readonly args_error?: string | null;
  /** Set by the execution once the call has run. */
  duration_ms?: number;
};
