// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/http/xhr.ts — XHR upload with progress (sandbox imports), tied to a session owner: a session end aborts the upload. */
import type { SessionManager } from "../../features/auth/session";

export interface XhrResponse {
  ok: boolean;
  status: number;
  data: unknown;
  aborted?: true;
  timeout?: true;
}

/** Control of an import in progress (features/editor/sandbox-import.ts): `cancelled` set by the cross button, `xhr` aborted by it. */
export interface XhrControl {
  cancelled?: boolean;
  xhr?: XMLHttpRequest | null;
}

const TIMEOUT_MS = 10 * 60 * 1000;

/** POSTs a body with upload progress; an answer from a past generation is returned as an abort. */
export function sendXhr(
  session: SessionManager,
  url: string,
  body: XMLHttpRequestBodyInit,
  progress?: ((loaded: number, total: number) => void) | null,
  control?: XhrControl | null,
): Promise<XhrResponse> {
  return new Promise((resolve) => {
    if (control?.cancelled) {
      resolve({ ok: false, status: 0, data: null, aborted: true });
      return;
    }
    const owner = session.owner("import-xhr");
    const xhr = new XMLHttpRequest();
    let finished = false;
    const finish = (r: XhrResponse): void => {
      if (finished) return;
      finished = true;
      if (control && control.xhr === xhr) control.xhr = null;
      owner.release();
      resolve(r);
    };
    owner.add(() => {
      if (!finished) xhr.abort();
    });
    xhr.open("POST", url);
    xhr.timeout = TIMEOUT_MS;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && progress) progress(e.loaded, e.total);
    };
    xhr.onload = () => {
      if (!owner.active || !session.isCurrent(owner.generation)) {
        finish({ ok: false, status: 0, data: null, aborted: true });
        return;
      }
      let data: unknown;
      try {
        data = JSON.parse(xhr.responseText) as unknown;
      } catch {
        data = null;
      }
      finish({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, data });
    };
    xhr.onerror = () => finish({ ok: false, status: 0, data: null });
    xhr.onabort = () => finish({ ok: false, status: 0, data: null, aborted: true });
    xhr.ontimeout = () => finish({ ok: false, status: 0, data: null, timeout: true });
    if (control) control.xhr = xhr;
    xhr.send(body);
  });
}
