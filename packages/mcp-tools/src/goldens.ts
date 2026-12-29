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

/** Differences between a tool's TS signature and the golden signature: names, order, required parameters. */
export function ecartsSignature(
  golden: Golden,
  nom: string,
  signature: DefinitionOutil["signature"],
): string[] {
  const fonction = golden.fonctions[nom];
  if (fonction === undefined) return [`tool missing from golden ${golden.famille}: ${nom}`];
  const ts = Object.entries(signature).map(([k, s]) => ({
    nom: s.options.alias ?? k,
    requis: !s.options.defaut,
  }));
  const ecarts: string[] = [];
  const goldenNames = fonction.parametres.map((p) => p.nom);
  if (ts.map((p) => p.nom).join(",") !== goldenNames.join(","))
    ecarts.push(`${nom}: parameters ${ts.map((p) => p.nom).join(",")} ≠ ${goldenNames.join(",")}`);
  for (const p of fonction.parametres) {
    const t = ts.find((x) => x.nom === p.nom);
    if (t !== undefined && t.requis !== p.requis)
      ecarts.push(`${nom}.${p.nom}: ${p.requis ? "required" : "optional"} in Python`);
  }
  return ecarts;
}

/** Tool of a ported family: published definition as the golden freezes it, function name of validation errors. */
export function outilDuGolden(
  golden: Golden,
  nom: string,
  o: Pick<DefinitionOutil, "signature" | "traiter" | "motsClesSeuls">,
): DefinitionOutil {
  const definition = golden.outils.find((d) => d["name"] === nom);
  if (definition === undefined) throw new Error(`tool missing from golden ${golden.famille}: ${nom}`);
  const ecarts = ecartsSignature(golden, nom, o.signature);
  if (ecarts.length > 0) throw new Error(`signature different from Python's: ${ecarts.join(" ; ")}`);
  return {
    nom,
    famille: golden.famille,
    fonction: golden.fonctions[nom]?.fonction ?? nom,
    definition,
    signature: o.signature,
    ...(o.motsClesSeuls ? { motsClesSeuls: true } : {}),
    traiter: o.traiter,
  };
}
