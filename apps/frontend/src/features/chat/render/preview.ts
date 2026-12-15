// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/preview.ts — isolated HTML preview: opaque-origin iframe to /apercu-code, handshake then a single send of the HTML (chat HTML blocks and decoration preview). */

// Preview document served by the core with its own CSP (a srcdoc would inherit the page's).
export const PREVIEW_URL = "/apercu-code";
export const PREVIEW_READY = "elpis-apercu-pret";

/** Wires `frame` to the preview page and sends it `html` once ready; returns the cancel function. */
export function openPreview(frame: HTMLIFrameElement, html: string): () => void {
  frame.setAttribute("sandbox", "allow-scripts");
  // Opaque origin (without allow-same-origin): the HTML goes to "*" and only to the handshake of this frame.
  const listening = (e: MessageEvent): void => {
    if (!frame.contentWindow || e.source !== frame.contentWindow || e.data !== PREVIEW_READY) return;
    window.removeEventListener("message", listening);
    frame.contentWindow.postMessage(html, "*");
  };
  window.addEventListener("message", listening);
  frame.src = PREVIEW_URL;
  return () => window.removeEventListener("message", listening);
}
