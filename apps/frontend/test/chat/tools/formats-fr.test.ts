// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/tools/formats-fr.test.ts — formats du fil en français (« 12,3 k », « 1,2 s », jetons). */
import { describe, expect, it } from "vitest";

import { fmtKvCache, metricsTooltip } from "../../../src/features/chat/core/formats";
import { fmtCompaction, fmtDuration } from "../../../src/features/chat/tools/format";
import { fmtTokenCount } from "../../../src/utils/pure-utils";

describe("formats en français", () => {
  it("durées : virgule décimale sous 10 s, puis secondes, minutes, heures", () => {
    expect([50, 400, 1250, 3000, 18_400, 82_000, 7_503_000].map(fmtDuration)).toEqual([
      "< 0,1 s",
      "0,4 s",
      "1,2 s",
      "3 s",
      "18 s",
      "1 min 22 s",
      "2 h 05 min",
    ]);
  });

  it("jetons : « 12,3 k », « 1,2 M », même format partout", () => {
    expect([12_300, 1_234_567, 845].map(fmtTokenCount)).toEqual(["12,3 k", "1,2 M", "845"]);
    expect(fmtKvCache({ kv_cache: { used: 12_300, total: 32_768 } })).toBe("12,3 k/32,8 k");
    expect(fmtCompaction({ tokens_before: 31_000, tokens_after: 9000, tokens_saved: 22_000 })).toBe(
      "31 k → 9 k jetons (−71 %)",
    );
    expect(
      metricsTooltip({ model: "m", input_tokens: 10, read_tps: 45, output_tokens: 5, write_tps: 30 }),
    ).toContain("45 jetons/s");
  });
});
