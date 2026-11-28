// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/famille.ts — famille `fs` servie par l'hôte (llm_core/tools/fs_tools.py) : read_file, write_file, edit_file, list_files, manage_files et code, définitions figées par le golden Python. */
import type { PortProfilRappel } from "@elpis/sandbox";
import type { Dict } from "@elpis/common";
import { typedToolFromGolden } from "@elpis/mcp-tools";
import type { ContexteAppel, Golden, ToolDefinition } from "@elpis/mcp-tools";
import goldenFs from "./fs.golden.json" with { type: "json" };

import { gardeDisque, politiqueFs, sousGardeDisque } from "../disque";
import type { GardeDisque } from "../disque";
import { brancherRappelProfil } from "../espace";
import { enrichirErreur } from "./edition";
import { editFile, writeFile } from "./ecriture";
import {
  codeArgumentsSchema,
  editFileArgumentsSchema,
  listFilesArgumentsSchema,
  manageFilesArgumentsSchema,
  readFileArgumentsSchema,
  writeFileArgumentsSchema,
} from "./fs-arguments-schema";
import { manageFiles } from "./gestion";
import { readFile } from "./lecture";
import { listFiles } from "./liste";
import { codeOutil } from "./navigation";

/** Outils de la famille `fs`, dans l'ordre de `register` (fs_tools.py) ; `disque` : garde de remplissage des écritures (harnais N-08). */
export function outilsFs(disque: GardeDisque | null = null): ToolDefinition[] {
  const g = goldenFs as Golden;
  const garde = (outil: string, v: Dict, ctx: ContexteAppel, f: () => Promise<Dict>): Promise<Dict> =>
    sousGardeDisque(disque, ctx, politiqueFs(outil, v), f);
  return [
    typedToolFromGolden(g, "read_file", {
      arguments: readFileArgumentsSchema,
      traiter: async (v, ctx) => enrichirErreur(await readFile(v, ctx)),
    }),
    typedToolFromGolden(g, "write_file", {
      arguments: writeFileArgumentsSchema,
      traiter: async (v, ctx) => enrichirErreur(await garde("write_file", v, ctx, () => writeFile(v, ctx))),
    }),
    typedToolFromGolden(g, "edit_file", {
      arguments: editFileArgumentsSchema,
      traiter: async (v, ctx) => enrichirErreur(await garde("edit_file", v, ctx, () => editFile(v, ctx))),
    }),
    typedToolFromGolden(g, "list_files", {
      arguments: listFilesArgumentsSchema,
      traiter: async (v, ctx) => enrichirErreur(await listFiles(v, ctx)),
    }),
    typedToolFromGolden(g, "manage_files", {
      arguments: manageFilesArgumentsSchema,
      traiter: async (v, ctx) =>
        enrichirErreur(await garde("manage_files", v, ctx, () => manageFiles(v, ctx))),
    }),
    typedToolFromGolden(g, "code", {
      arguments: codeArgumentsSchema,
      traiter: async (v, ctx) => enrichirErreur(await codeOutil(v, ctx)),
    }),
  ];
}

/** Famille `fs` de l'hôte (forme `FabriqueNative` de B3-10b) : espace de chaque appel = bac du compte sous le profil effectif (rappel au core). */
export function familleFs(o: { readonly rappel?: PortProfilRappel | null } = {}): {
  famille: string;
  outils: readonly ToolDefinition[];
} {
  if (o.rappel) brancherRappelProfil(o.rappel);
  return { famille: "fs", outils: outilsFs(gardeDisque(o.rappel ?? null)) };
}
