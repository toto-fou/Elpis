// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/clipboard.ts — copy of a text to the clipboard, over plain HTTP too. */
import { log } from "../platform/log";

/** Outside a secure context (HTTP on a LAN address) `navigator.clipboard` is absent: the browser copies a selection instead. */
function copySelection(text: string): boolean {
  const area = Object.assign(document.createElement("textarea"), { value: text });
  area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  document.body.appendChild(area);
  area.focus();
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  return copied;
}

/** Copies a text; false when the browser allows neither way. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) {
    log.debug("[clipboard] write refused", err);
  }
  return copySelection(text);
}
