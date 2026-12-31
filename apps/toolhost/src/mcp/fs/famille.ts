// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/famille.ts — `fs` family served by the host: read_file, write_file, edit_file, list_files, manage_files and code. */
import type { Dict } from "@elpis/common";
import { servedTool } from "@elpis/mcp-tools";
import type { ContexteAppel, ToolDefinition } from "@elpis/mcp-tools";

import { gardeDisque, politiqueFs, sousGardeDisque } from "../disque";
import type { GardeDisque } from "../disque";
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

/** Tools of the `fs` family, in the order of `register` (fs_tools.py); `disque`: disk usage guard of the writes (harness N-08). */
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

/** `fs` family of the host (`FabriqueNative` shape of B3-10b): space of each call = the account's sandbox, callback to the core for the quota. */
export function familleFs(o: { readonly rappel?: unknown } = {}): {
  famille: string;
  outils: readonly ToolDefinition[];
} {
  return { famille: "fs", outils: outilsFs(gardeDisque(o.rappel ?? null)) };
}
