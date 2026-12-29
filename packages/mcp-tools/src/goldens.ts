// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/goldens.ts — the `desktop` family read from its JSON: published definitions and Python signatures. */
import type { Dict } from "@elpis/common";

import type { DefinitionOutil } from "./serveur";

export interface ParametrePython {
  readonly nom: string;
  readonly annotation: string;
  readonly requis: boolean;
  readonly defaut?: unknown;
}

/** Content of a `<family>.golden.json` file, kept next to the code that serves the family. */
export interface Golden {
  readonly source: string;
  readonly famille: string;
  readonly outils: readonly Dict[];
  readonly fonctions: Readonly<
    Record<string, { readonly fonction: string; readonly parametres: readonly ParametrePython[] }>
  >;
}

/** Tool of a ported family: published definition as the golden freezes it, function name of validation errors. */
export function outilDuGolden(
  golden: Golden,
  nom: string,
  o: Pick<DefinitionOutil, "signature" | "traiter">,
): DefinitionOutil {
  const definition = golden.outils.find((d) => d["name"] === nom);
  if (definition === undefined) throw new Error(`tool missing from golden ${golden.famille}: ${nom}`);
  return {
    nom,
    famille: golden.famille,
    fonction: golden.fonctions[nom]?.fonction ?? nom,
    definition,
    ...o,
  };
}
