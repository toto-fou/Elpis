// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/send-file.ts — a file of the computer written in the sandbox, 8 MB at a time; what an interrupted one left there is removed. */
import type { HttpClient } from "../../platform/http/client";
import { sendXhr } from "../../platform/http/xhr";
import type { XhrControl, XhrResponse } from "../../platform/http/xhr";

const CHUNK = 8 * 1024 * 1024;

export async function sendFile(
  http: HttpClient,
  file: File,
  path: string,
  progress: (done: number) => void,
  control: XhrControl,
): Promise<XhrResponse> {
  const size = file.size || 0;
  const total = Math.max(1, Math.ceil(size / CHUNK));
  const url = "/api/sandbox/upload-chunk?path=" + encodeURIComponent(path);
  // Names the temporary file on the server.
  const id = "&upload_id=" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  for (let index = 0; index < total; index++) {
    const start = index * CHUNK;
    const r = await sendXhr(
      http.session,
      `${url}&index=${index}&total=${total}&size=${size}${id}`,
      file.slice(start, Math.min(start + CHUNK, size)),
      (loaded) => progress(start + loaded),
      control,
    );
    if (r.ok) continue;
    // A second time 2.5 s later: a chunk may be processed after the abandon.
    const clean = (): void => void http.delete(url + id);
    if (r.status !== 401) {
      clean();
      setTimeout(clean, 2500);
    }
    return r;
  }
  return { ok: true, status: 200, data: { done: true } };
}
