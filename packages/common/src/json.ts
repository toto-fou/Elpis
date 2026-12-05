// SPDX-License-Identifier: MIT
/** packages/common/src/json.ts — a decimal number that keeps its decimal spelling in JSON (`1.0`), and `JSON.rawJSON`. */
import { floatLiteral } from "./canonical-json";

/** `JSON.rawJSON` (Node 21+), absent des déclarations de TypeScript 6. */
export const rawJSON = (JSON as unknown as { rawJSON(texte: string): unknown }).rawJSON;

/** A decimal number that keeps its decimal spelling: `String()` and `JSON.stringify` write `1.0`, never `1`; NaN and ±Infinity included. */
export class DecimalJson {
  readonly valeur: number;

  constructor(valeur: number) {
    this.valeur = valeur;
  }

  valueOf(): number {
    return this.valeur;
  }

  /** Shortest round-trip digits with a point or an exponent (`1.0`, `1e+16`, `1e-05`), or `nan`, `inf`, `-inf`. */
  toString(): string {
    const x = this.valeur;
    if (Number.isNaN(x)) return "nan";
    if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
    return floatLiteral(x);
  }

  /** A raw JSON number in the same spelling (`1.0`); a non-finite one stays a number, which `JSON.stringify` writes `null`. */
  toJSON(): unknown {
    return Number.isFinite(this.valeur) ? rawJSON(floatLiteral(this.valeur)) : this.valeur;
  }
}
