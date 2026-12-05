// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/goldens.ts — goldens `tools/list` des familles (relevés sur local_mcp_server.py) : définitions publiées figées et signatures Python. */
import type { Dict } from "@elpis/common";

import type { output } from "zod";

import type { ContexteAppel } from "./contexte";
import type { DefinitionOutil, TypedToolDefinition } from "./serveur";
import { checkArgumentNames } from "./tool-arguments-schema";
import type { ToolArgumentsSchema } from "./tool-arguments-schema";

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

/** Écarts entre la signature TS d'un outil et la signature Python du golden : noms, ordre, paramètres requis. */
export function ecartsSignature(
  golden: Golden,
  nom: string,
  signature: DefinitionOutil["signature"],
): string[] {
  const fonction = golden.fonctions[nom];
  if (fonction === undefined) return [`outil absent du golden ${golden.famille} : ${nom}`];
  const ts = Object.entries(signature).map(([k, s]) => ({
    nom: s.options.alias ?? k,
    requis: !s.options.defaut,
  }));
  const ecarts: string[] = [];
  const goldenNames = fonction.parametres.map((p) => p.nom);
  if (ts.map((p) => p.nom).join(",") !== goldenNames.join(","))
    ecarts.push(`${nom} : paramètres ${ts.map((p) => p.nom).join(",")} ≠ ${goldenNames.join(",")}`);
  for (const p of fonction.parametres) {
    const t = ts.find((x) => x.nom === p.nom);
    if (t !== undefined && t.requis !== p.requis)
      ecarts.push(`${nom}.${p.nom} : ${p.requis ? "requis" : "facultatif"} en Python`);
  }
  return ecarts;
}

/** Outil d'une famille portée : définition publiée telle que le golden la fige, fonction Python des erreurs de validation. */
export function outilDuGolden(
  golden: Golden,
  nom: string,
  o: Pick<DefinitionOutil, "signature" | "traiter" | "motsClesSeuls">,
): DefinitionOutil {
  const definition = golden.outils.find((d) => d["name"] === nom);
  if (definition === undefined) throw new Error(`outil absent du golden ${golden.famille} : ${nom}`);
  const ecarts = ecartsSignature(golden, nom, o.signature);
  if (ecarts.length > 0) throw new Error(`signature différente du Python : ${ecarts.join(" ; ")}`);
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

/** A tool of a ported family read by its own argument schema: the definition the golden freezes, the schema (same argument names and required ones, or it throws), the handler of the parsed value. */
export function typedToolFromGolden<S extends ToolArgumentsSchema>(
  golden: Golden,
  name: string,
  o: { readonly arguments: S; traiter(args: output<S>, ctx: ContexteAppel, raw: Dict): unknown },
): TypedToolDefinition<S> {
  const definition = golden.outils.find((d) => d["name"] === name);
  if (definition === undefined) throw new Error(`tool missing from the ${golden.famille} golden: ${name}`);
  checkArgumentNames(name, definition["inputSchema"], o.arguments);
  return {
    nom: name,
    famille: golden.famille,
    definition,
    arguments: o.arguments,
    traiter: (args, ctx, raw) => o.traiter(args, ctx, raw),
  };
}
