// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/office/famille.ts — famille `office` servie par l'hôte : 7 outils Word et PowerPoint sur les définitions du golden, moteur Python (`services/office/elpis_office`) en worker, fichiers, graphiques et conversions faits par l'hôte. */
import { existsSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { racineDepot } from "@elpis/config";
import { err, getChatId, getUsername, typedToolFromGolden } from "@elpis/mcp-tools";
import type { ContexteAppel, Golden, ToolArgumentsSchema } from "@elpis/mcp-tools";
import {
  docxCreateArgumentsSchema,
  docxEditArgumentsSchema,
  docxReadArgumentsSchema,
  officeExportArgumentsSchema,
  pptxCreateArgumentsSchema,
  pptxEditArgumentsSchema,
  pptxReadArgumentsSchema,
} from "./office-arguments-schema";
import goldenOffice from "./office.golden.json" with { type: "json" };
import { userIdFor } from "@elpis/security";

import type { Journal } from "../../journal";
import { convertBytes } from "../../office/apercu";
import { sofficeBin } from "../../office/conversion";
import { Espace } from "../espace";
import type { FabriqueNative } from "../natives";
import { dossierGraphiquesParDefaut, creerRappels, rendreEchartsParNode } from "./rappels";
import type { DepsRappels } from "./rappels";
import { CanalOffice, ErreurWorker } from "./worker";

const GOLDEN = goldenOffice as Golden;

let canalPartage: CanalOffice | null = null;

/** Arrêt de l'hôte : le worker Python est prié de finir, puis tué après un délai. */
export async function arreterWorkerOffice(): Promise<void> {
  const canal = canalPartage;
  canalPartage = null;
  await canal?.fermer();
}

function scriptRendu(): string {
  return path.join(racineDepot(), "services/office", "elpis_office", "echarts_ssr.mts");
}

function traiterOffice(nom: string, journal: Journal) {
  return async (_args: unknown, ctx: ContexteAppel, brut: Dict): Promise<Dict> => {
    const username = getUsername(ctx);
    const args = Object.fromEntries(Object.entries(brut).filter(([, v]) => v !== null && v !== undefined));
    const soffice = sofficeBin() !== "";
    const deps: DepsRappels = {
      espace: (u) => Espace.pour(u),
      userId: userIdFor,
      convertir: convertBytes,
      rendreEcharts: rendreEchartsParNode(scriptRendu()),
      dossierGraphiques: dossierGraphiquesParDefaut,
      journal,
    };
    try {
      canalPartage ??= new CanalOffice({ journal });
      return await canalPartage.appeler({
        outil: nom,
        args,
        contexte: {
          session: `${username}:${getChatId(ctx)}`,
          convertir: soffice,
          svg_png: soffice,
          echarts_svg: existsSync(scriptRendu()),
        },
        signal: ctx.signal,
        rappels: creerRappels({ username, signal: ctx.signal }, deps),
      });
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      journal.warn(`[office] ${nom} a échoué : ${e instanceof Error ? e.message : String(e)}`);
      const detail =
        e instanceof ErreurWorker
          ? "the Office engine could not be started, or stopped during the call (the file may or may not have been modified)"
          : `${e instanceof Error ? e.name : "Error"}: ${String(e instanceof Error ? e.message : e)}`;
      return err("internal_error", `${nom} failed: ${detail}`, {
        fix: "Tell the user the file could not be processed; do not retry the same call unchanged.",
      });
    }
  };
}

/** `office` family of the host: the golden definitions and one Python worker shared by every account; the arguments go to the worker as received. */
export const familleOffice: FabriqueNative = ({ journal }) => {
  const tool = <S extends ToolArgumentsSchema>(name: string, schema: S) =>
    typedToolFromGolden(GOLDEN, name, { arguments: schema, traiter: traiterOffice(name, journal) });
  return {
    famille: "office",
    outils: [
      tool("docx_create", docxCreateArgumentsSchema),
      tool("docx_read", docxReadArgumentsSchema),
      tool("docx_edit", docxEditArgumentsSchema),
      tool("pptx_create", pptxCreateArgumentsSchema),
      tool("pptx_read", pptxReadArgumentsSchema),
      tool("pptx_edit", pptxEditArgumentsSchema),
      tool("office_export", officeExportArgumentsSchema),
    ],
  };
};
