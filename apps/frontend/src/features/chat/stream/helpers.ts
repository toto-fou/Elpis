// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/stream/helpers.ts — small helpers of the tool-call stream: displayable path, reading a sandbox file, snapshot before a write on the message (ported from `chat/_helpers_misc.js`). */
import type { Ref } from "vue";

import { canonPath } from "../../../utils/pure-utils.ts";
import type { HttpClient } from "../../../platform/http/client";

interface MessageDiff {
  _diffFiles?: Record<string, string | null> | null;
  [key: string]: unknown;
}

interface StreamHelpersCtx {
  http: HttpClient;
  _getStreamMsgs(): readonly MessageDiff[];
  _patch(idx: number, patch: Record<string, unknown>): void;
}

export function setupChatHelpersMisc(
  _vue: unknown,
  refs: { settings: Ref<{ sandbox_path_display?: string | null }> },
  ctx: StreamHelpersCtx,
) {
  const { settings } = refs;

  /** Sandbox path brought back to its displayable form (same canonization as the editor). */
  function _relPath<T>(p: T): T | string {
    if (!p) return p;
    return canonPath(p, settings.value.sandbox_path_display);
  }

  async function _prefetchSandboxFile(path: string): Promise<string | null> {
    const res = await ctx.http.text("/api/sandbox/download?path=" + encodeURIComponent(path));
    return res.type === "ok" ? res.value : null;
  }

  /** Keeps the snapshot of the first call of this turn for each path (the diff covers the whole turn). */
  function _recordDiffForMessage(msgIdx: number, path: string, before: string | null): void {
    if (msgIdx < 0) return;
    const current = ctx._getStreamMsgs()[msgIdx];
    if (!current) return;
    const prev = current._diffFiles || {};
    if (prev[path] !== undefined) {
      ctx._patch(msgIdx, { _diffPath: path, _diffBefore: prev[path] });
      return;
    }
    ctx._patch(msgIdx, {
      _diffFiles: { ...prev, [path]: before },
      _diffPath: path,
      _diffBefore: before,
    });
  }

  return { _relPath, _prefetchSandboxFile, _recordDiffForMessage };
}
