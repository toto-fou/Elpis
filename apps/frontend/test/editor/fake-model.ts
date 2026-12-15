// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/fake-model.ts — minimal Monaco text model for tests (ranges, counted operations). */
import type { EditableModel } from "../../src/features/editor/model-writing";
import type { EditRange } from "../../src/utils/minimal-edit";

/** Modèle texte minimal : applique les plages Monaco (lignes et colonnes à partir de 1) et compte les `setValue`. */
export class FakeModel implements EditableModel {
  text: string;
  setValues = 0;
  operations = 0;
  released = false;
  constructor(text: string) {
    this.text = text;
  }
  getValue(): string {
    return this.text;
  }
  setValue(t: string): void {
    this.setValues++;
    this.text = t;
  }
  isDisposed(): boolean {
    return this.released;
  }
  getFullModelRange(): EditRange {
    const lines = this.text.split("\n");
    return {
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: lines.length,
      endColumn: (lines[lines.length - 1] ?? "").length + 1,
    };
  }
  private offset(line: number, col: number): number {
    const lines = this.text.split("\n");
    let n = 0;
    for (let i = 0; i < line - 1; i++) n += (lines[i] ?? "").length + 1;
    return n + col - 1;
  }
  pushEditOperations(_s: [], ops: Array<{ range: EditRange; text: string }>): null {
    for (const { range, text } of ops) {
      this.operations++;
      const a = this.offset(range.startLineNumber, range.startColumn);
      const b = this.offset(range.endLineNumber, range.endColumn);
      this.text = this.text.slice(0, a) + text + this.text.slice(b);
    }
    return null;
  }
}
