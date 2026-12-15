// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/confirmation.ts — confirmation of an irreversible action by typing a word. */
import type { CtxAdmin } from "./types";

/** Asks to type the word; without a typed-input dialog in the host, falls back to the simple danger confirmation. */
export function confirmByWord(
  ctx: Pick<CtxAdmin, "openConfirm" | "openTypedConfirm">,
  title: string,
  text: string,
  word: string,
  label: string,
): Promise<boolean> {
  return ctx.openTypedConfirm
    ? ctx.openTypedConfirm(title, text, word, label)
    : ctx.openConfirm(title, text, true, label);
}
