// SPDX-License-Identifier: MIT
/** packages/common/test/thread-runs.test.ts — runs read in a chat thread: answered or not, several on an answer resumed, unreadable messages skipped. */
import { describe, expect, it } from "vitest";

import { recordedRun, threadRuns } from "../src/thread-runs";

describe("threadRuns", () => {
  it("tells an answered run from a question left without answer", () => {
    const thread = [
      { role: "user", content: "q1", run_ids: ["a"] },
      { role: "assistant", content: "r1", run_ids: ["a", "b"] },
      { role: "notice", content: "" },
      { role: "user", content: "q2", run_ids: [recordedRun("c")] },
    ];
    expect([...threadRuns(thread)]).toEqual([
      ["a", true],
      ["b", true],
      ["chat-c", false],
    ]);
  });

  it("finds none in what is not a thread", () => {
    for (const x of [undefined, null, "x", [null, 3, { run_ids: "a" }, { role: "user" }]])
      expect(threadRuns(x).size).toBe(0);
  });
});
