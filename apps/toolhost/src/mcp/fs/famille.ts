// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/famille.ts — `fs` family served by the host: read_file, write_file, edit_file, list_files, manage_files and code. */
import type { PortProfilRappel } from "@elpis/sandbox";
import type { Dict } from "@elpis/common";
import { servedTool } from "@elpis/mcp-tools";
import type { ContexteAppel, ToolDefinition } from "@elpis/mcp-tools";

import { gardeDisque, politiqueFs, sousGardeDisque } from "../disque";
import type { GardeDisque } from "../disque";
import { setProfileCallback } from "../space";
import { enrichirErreur } from "./edition";
import { editFile, writeFile } from "./ecriture";
import {
  codeTool,
  editFileTool,
  listFilesTool,
  manageFilesTool,
  readFileTool,
  writeFileTool,
} from "./fs-tools";
import { manageFiles } from "./gestion";
import { readFile } from "./lecture";
import { listFiles } from "./liste";
import { codeOutil } from "./navigation";

/** Outils de la famille `fs`, dans l'ordre de `register` (fs_tools.py) ; `disque` : garde de remplissage des écritures (harnais N-08). */
export function outilsFs(disque: GardeDisque | null = null): ToolDefinition[] {
  const garde = (outil: string, v: Dict, ctx: ContexteAppel, f: () => Promise<Dict>): Promise<Dict> =>
    sousGardeDisque(disque, ctx, politiqueFs(outil, v), f);
  return [
    servedTool(readFileTool, async (v, ctx) => enrichirErreur(await readFile(v, ctx))),
    servedTool(writeFileTool, async (v, ctx) =>
      enrichirErreur(await garde("write_file", v, ctx, () => writeFile(v, ctx))),
    ),
    servedTool(editFileTool, async (v, ctx) =>
      enrichirErreur(await garde("edit_file", v, ctx, () => editFile(v, ctx))),
    ),
    servedTool(listFilesTool, async (v, ctx) => enrichirErreur(await listFiles(v, ctx))),
    servedTool(manageFilesTool, async (v, ctx) =>
      enrichirErreur(await garde("manage_files", v, ctx, () => manageFiles(v, ctx))),
    ),
    servedTool(codeTool, async (v, ctx) => enrichirErreur(await codeOutil(v, ctx))),
  ];
}

/** Famille `fs` de l'hôte (forme `FabriqueNative` de B3-10b) : espace de chaque appel = bac du compte sous le profil effectif (rappel au core). */
export function familleFs(o: { readonly rappel?: PortProfilRappel | null } = {}): {
  famille: string;
  outils: readonly ToolDefinition[];
} {
  if (o.rappel) setProfileCallback(o.rappel);
  return { famille: "fs", outils: outilsFs(gardeDisque(o.rappel ?? null)) };
}
