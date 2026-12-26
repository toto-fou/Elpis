// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/pages.ts — the pages of an Office file, drawn by the engine in one of its threads. */
import { journalDe } from "@elpis/common";
import { Notes, OfficeError } from "@elpis/office";

import { engine, NOWHERE } from "../engine/pool";
import { PreviewError } from "./error";

const log = journalDe("office");
/** Cells of a workbook that its pages show: some fifty pages. */
const CELLS_SHOWN = 25_000;
const LONGEST_MS = 60_000;
/** Time a preview waits in all, for its turn and its pages. */
const WAITED_MS = 80_000;

/** What the interface says of a refusal of the engine, by its code. */
const REFUSALS: Readonly<Record<string, readonly [code: string, status: number, message: string]>> = {
  bad_file: ["invalid", 422, "Fichier illisible"],
  too_large: ["too_large", 413, "Aperçu trop lourd"],
  timeout: ["timeout", 504, "Conversion trop longue (délai dépassé)"],
  fonts_missing: ["fonts_missing", 503, "Polices des aperçus absentes du serveur"],
};

interface DrawnPages {
  readonly pdf: Uint8Array;
  readonly count: number;
  readonly truncated: boolean;
}

/** Draws a file of an account. */
export async function drawPages(file: Uint8Array, account: string): Promise<DrawnPages> {
  const start = performance.now();
  const signal = AbortSignal.timeout(WAITED_MS);
  try {
    const { answer, bytes } = await engine.run(
      { tool: "pdf", given: { cells: CELLS_SHOWN }, file, plain: true, charts: "" },
      { account, workspace: NOWHERE, notes: new Notes(), signal, longest: LONGEST_MS },
    );
    const count = Number(answer["pages"]);
    log.info(`[office] ${count} pages drawn in ${Math.round(performance.now() - start)} ms`);
    return { pdf: bytes as Uint8Array, count, truncated: answer["cut"] === true };
  } catch (error) {
    if (signal.aborted) throw new PreviewError("timeout", 503, "Serveur occupé, réessayez dans un instant");
    if (!(error instanceof OfficeError)) throw error;
    throw new PreviewError(...(REFUSALS[error.code] ?? (["failed", 500, "Conversion échouée"] as const)));
  }
}
