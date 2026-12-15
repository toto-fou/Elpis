// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/web-captures.ts — web capture carousel of an assistant message and release of their blob URLs (ported from `chat/_webshot.js`). */
import type { Ref } from "vue";
import { log } from "../../../platform/log";

interface CaptureMutable {
  blobUrl?: string | null;
  [key: string]: unknown;
}

interface MessageCaptures {
  webScreenshots?: CaptureMutable[] | null;
  webScreenshotIdx?: number | null;
  webScreenshotExpanded?: boolean;
  [key: string]: unknown;
}

/** Revokes the blob URLs of the captures of the given messages (1 to 2 MB each). */
export function revokeCaptures(messages: readonly unknown[]): void {
  for (const m of messages) {
    const caps = m && typeof m === "object" ? (m as MessageCaptures).webScreenshots : null;
    if (!Array.isArray(caps)) continue;
    for (const s of caps) {
      if (s && s.blobUrl) {
        try {
          URL.revokeObjectURL(s.blobUrl);
        } catch (err) {
          log.debug("[chat] blob URL already revoked", err);
        }
        s.blobUrl = null;
      }
    }
  }
}

export function setupChatWebshot(_vue: unknown, refs: { messages: Ref<readonly unknown[]> }) {
  const { messages } = refs;

  // Reloaded (frozen) message: replaced at its index; live message: modified in place.
  function patchMessage(msg: MessageCaptures, patch: Partial<MessageCaptures>): void {
    if (!Object.isFrozen(msg)) {
      Object.assign(msg, patch);
      return;
    }
    const list = messages.value as unknown[];
    const i = list.indexOf(msg);
    if (i >= 0) list[i] = Object.freeze({ ...msg, ...patch });
  }

  function _revokeAllWebShotBlobs(): void {
    try {
      revokeCaptures(messages.value);
    } catch (err) {
      log.debug("[chat] capture revoke skipped while list is replaced", err);
    }
  }

  function webShotPrev(msg: MessageCaptures | null | undefined): void {
    const n = msg?.webScreenshots?.length;
    if (!msg || !n) return;
    const cur = msg.webScreenshotIdx ?? n - 1;
    patchMessage(msg, { webScreenshotIdx: (cur - 1 + n) % n });
  }

  function webShotNext(msg: MessageCaptures | null | undefined): void {
    const n = msg?.webScreenshots?.length;
    if (!msg || !n) return;
    const cur = msg.webScreenshotIdx ?? n - 1;
    patchMessage(msg, { webScreenshotIdx: (cur + 1) % n });
  }

  function webShotToggleExpand(msg: MessageCaptures | null | undefined): void {
    if (msg) patchMessage(msg, { webScreenshotExpanded: !msg.webScreenshotExpanded });
  }

  function webShotGoto(msg: MessageCaptures | null | undefined, i: number): void {
    if (msg?.webScreenshots && i >= 0 && i < msg.webScreenshots.length)
      patchMessage(msg, { webScreenshotIdx: i });
  }

  return { _revokeAllWebShotBlobs, webShotPrev, webShotNext, webShotToggleExpand, webShotGoto };
}
