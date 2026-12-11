// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/download.ts — sandbox downloads in place: the server zips folders and selections (a refusal comes before any byte), the browser saves the archive and shows its progress. */
import { downloadJobStartSchema } from "@elpis/contracts";

import type { ClientHttp } from "../../platform/http/client";
import type { ApiResult } from "../../platform/http/resultat";

/** Saves `href` through the browser's own download, in the same tab. */
export function downloadLink(href: string, name: string): void {
  const a = document.createElement("a");
  a.href = href;
  a.rel = "noopener";
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Asks the server for the zip of `paths` (folders kept whole), then hands it to the browser's own download. */
export async function startDownload(http: ClientHttp, paths: readonly string[]): Promise<ApiResult<unknown>> {
  const r = await http.requete(
    "/api/sandbox/download/job",
    { method: "POST" },
    { json: { paths }, schema: downloadJobStartSchema },
  );
  if (r.type === "ok")
    downloadLink(`/api/sandbox/download/job/${encodeURIComponent(r.valeur.id)}`, r.valeur.name);
  return r;
}
