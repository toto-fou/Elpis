// SPDX-License-Identifier: MIT
/** packages/common/src/format.ts — the tool-result wrapper template (named fields and doubled braces only) and readable sizes. */

/** Gabarit `str.format` limité à `{tool}`, `{result}` et aux accolades doublées ; tout autre champ lève. */
export function formatGabarit(gabarit: string, champs: Readonly<Record<string, string>>): string {
  return gabarit.replace(/\{\{|\}\}|\{([^{}]*)\}|[{}]/gu, (m, nom: string | undefined) => {
    if (m === "{{") return "{";
    if (m === "}}") return "}";
    if (nom !== undefined && Object.hasOwn(champs, nom)) return champs[nom]!;
    throw new Error(`template field not supported: ${m}`);
  });
}

const BINARY_UNITS = ["B", "KiB", "MiB", "GiB", "TiB"] as const;

/** A size brought under 1024, and the rank of its unit: 0 for bytes, 4 for TiB. */
export function scaledSize(bytes: number): { value: number; rank: number } {
  let value = bytes;
  let rank = 0;
  while (value >= 1024 && rank < BINARY_UNITS.length - 1) {
    value /= 1024;
    rank += 1;
  }
  return { value, rank };
}

/** A size in binary units for a command, one decimal under 10. */
export function readableSize(bytes: number): string {
  const { value, rank } = scaledSize(bytes);
  const digits = value < 10 && rank > 0 ? 10 : 1;
  return `${Math.round(value * digits) / digits} ${BINARY_UNITS[rank] ?? "B"}`;
}
