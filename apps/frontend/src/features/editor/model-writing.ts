// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/model-writing.ts — programmatic writes into a Monaco model through edit operations (never `setValue`, which empties the undo history). */
import { log } from "../../platform/log";
import { compute } from "../../utils/minimal-edit";
import type { EditRange } from "../../utils/minimal-edit";

/** Subset of `ITextModel` used here (the full type lives in the Monaco chunk, loaded on demand). */
export interface EditableModel {
  getValue(): string;
  getFullModelRange(): EditRange;
  pushEditOperations(
    selections: [],
    operations: Array<{ range: EditRange; text: string }>,
    cursor: () => null,
  ): unknown;
  isDisposed?(): boolean;
}

const normalize = (t: string): string => t.replace(/\r\n?/g, "\n");

/** Replaces the content with the minimal edit; false if the model is released or refuses the edit. */
export function replaceContent(model: EditableModel, text: string): boolean {
  if (model.isDisposed?.()) return false;
  const previous = model.getValue();
  const edit = compute(previous, text);
  if (!edit) return true;
  const noCursor = (): null => null;
  try {
    model.pushEditOperations([], [{ range: edit.range, text: edit.text }], noCursor);
  } catch (err) {
    log.warn("[editor] minimal edit rejected by model:", err);
    return false;
  }
  if (normalize(model.getValue()) === normalize(text)) return true;
  // Safety net: the minimal edit did not give the expected text, so the whole content is replaced in one operation.
  try {
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: text }], noCursor);
  } catch (err) {
    log.warn("[editor] full replacement rejected by model:", err);
    return false;
  }
  return normalize(model.getValue()) === normalize(text);
}

/** Minimal edit from `previous` to `next`; changed range (lines of the new text), or null if nothing changed or the full replacement took over. */
export function minimalEdit(
  model: EditableModel,
  previous: string,
  next: string,
): { startLine: number; endLine: number; changed: number } | null {
  const edit = compute(previous, next);
  if (!edit) return null;
  try {
    model.pushEditOperations([], [{ range: edit.range, text: edit.text }], () => null);
  } catch {
    replaceContent(model, next);
    return null;
  }
  // Safety net: the buffer must equal the new text (line endings aside), otherwise it would be saved wrong.
  try {
    if (normalize(model.getValue()) !== normalize(next)) replaceContent(model, next);
  } catch (err) {
    log.warn("[editor] buffer check after edit failed:", err);
  }
  return { startLine: edit.startLine, endLine: edit.endLine, changed: edit.changed };
}

/** Minimal edit then check: false if the buffer does not equal `next` (line endings aside), so it was not adopted. */
export function applyEdit(model: EditableModel, previous: string, next: string): boolean {
  try {
    minimalEdit(model, previous, next);
    return normalize(model.getValue()) === normalize(next);
  } catch (err) {
    log.warn("[editor] edit could not be applied:", err instanceof Error ? err.name : "error");
    return false;
  }
}
