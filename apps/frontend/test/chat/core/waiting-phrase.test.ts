// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/waiting-phrase.test.ts — a turn keeps the waiting phrase it drew while it reads the prompt or thinks, with the prefill percent; screen readers hear "thinking". */
import { describe, expect, it } from "vitest";

import { statusPhase } from "../../../src/features/chat/core/formats";
import type { ChatMessageData } from "../../../src/features/chat/core/types";
import { WAITING_PHRASES } from "../../../src/features/chat/core/waiting-phrase";
import { t } from "../../../src/platform/i18n";

describe("waiting phrase", () => {
  it("the turn's phrase while waiting, with the prefill percent; the plain word without one", () => {
    const key = WAITING_PHRASES.keys[3]!;
    const msg = {
      role: "assistant",
      content: "",
      _statusKind: "think",
      _statusLine: "x",
      _waitPhrase: key,
    } as ChatMessageData;
    const phrase = t(key);
    expect(statusPhase(msg)).toEqual({
      kind: "think",
      label: phrase,
      spoken: t("chat:stream.thinking.default"),
    });
    expect(statusPhase({ ...msg, _prefillPct: 42 })?.label).toBe(
      t("chat:core.status.prefill_phrase", { phrase, pct: 42 }),
    );
    expect(statusPhase({ ...msg, _waitPhrase: undefined })).toEqual({
      kind: "think",
      label: t("chat:core.status.thinking"),
    });
  });
});
