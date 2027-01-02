// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/download.ts — hands a file made or read by the page over to the browser. */

/** Downloads a Blob: anchor in the document and deferred revoke (otherwise Firefox aborts silently). */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
