// SPDX-License-Identifier: MIT
/** apps/toolhost/src/tool-refusal.ts — a refusal whose message the model reads as the tool's error result. */

/** A guard or engine refusal (bad path, bad ref, ambiguous edit, slow pattern): the tool answers with its message, never as an unexpected failure. */
export class ToolRefusal extends Error {
  override name = "ToolRefusal";
}
