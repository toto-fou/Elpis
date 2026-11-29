// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/statut-linear-time.test.ts — `Status:` and `Verdict:` head lines and the wrapping code fence: outcomes on a corpus of forms, and linear time on long runs of blanks. */
import { describe, expect, it } from "vitest";

import { statutDeclare, verdictDeclare } from "../../../../src/tools/builtin/task/statut";

const TABS = "\t".repeat(50_000);

type Row = readonly [string, ReturnType<typeof statutDeclare>, ReturnType<typeof verdictDeclare>];

const CORPUS: readonly Row[] = [
  ["Status: done", "done", null],
  ["status:done", "done", null],
  ["STATUT : fait", "done", null],
  ["   - Status: partial", "partial", null],
  ["    Status: done", "unknown", null],
  ["## Status: blocked", "blocked", null],
  ["#Status: done", "done", null],
  ["####### Status: done", "unknown", null],
  ["**Status:** done", "done", null],
  ["*Status*: **done**", "done", null],
  ["`Status`:\t`partial`", "partial", null],
  ["Status: \t ** \t done", "done", null],
  ["Status: _*`\tpartial", "partial", null],
  ["Status: __done", "done", null],
  ["Status: done__", "unknown", null],
  ["Status:", "unknown", null],
  ["Status: **\nblocked", "blocked", null],
  ["Status : done", "done", null],
  ["Status - done", "unknown", null],
  ["Statuses: done", "unknown", null],
  ["\u017Ftatus: done", "done", null],
  ["+ Statut: bloqué", "blocked", null],
  ["Status: done\rmore", "unknown", null],
  ["Status: done\u2028", "unknown", null],
  ["Status: done\u2029x", "unknown", null],
  ["Status:\r\ndone", "done", null],
  ["Status: done\r\nVerdict: pass", "done", "pass"],
  ["Verdict: pass", "unknown", "pass"],
  ["Verdict:\t**FAILED**", "unknown", "fail"],
  ["Verdict: pass | fail", "unknown", null],
  ["Verdict: pass\r", "unknown", null],
  ["Status: done | partial | blocked", "unknown", null],
  ["```markdown\nStatus: partial\n```", "partial", null],
  ["```  md-x \t\nStatus: partial\n```", "partial", null],
  ["``` \t \nStatus: partial\n```", "partial", null],
  ["```md x\nStatus: partial\n```", "unknown", null],
  ["```md!\nStatus: partial\n```", "unknown", null],
  ["~~~\nStatus: done\n~~~", "done", null],
  ["````\nStatus: done\n```", "unknown", null],
  ["```\nStatus: done\n```` \t", "done", null],
  ["Status:" + TABS + "\r", "unknown", null],
  ["Status:" + "\t".repeat(5_000) + "\u2028", "unknown", null],
  ["Verdict:" + TABS + "\r", "unknown", null],
  ["Status:" + TABS + "done", "done", null],
  ["```" + TABS + "!\nStatus: done\n```", "unknown", null],
  ["```" + TABS + "\nStatus: done\n```", "done", null],
  ["```md" + TABS + "x\nStatus: done\n```", "unknown", null],
];

describe("head declarations of a report", () => {
  it.each(CORPUS)("%j gives the same status and verdict", (report, status, verdict) => {
    expect(statutDeclare(report)).toBe(status);
    expect(verdictDeclare(report)).toBe(verdict);
  });

  it.each([
    "Status:" + TABS + "\r",
    "Verdict:" + TABS + "\r",
    "Status:" + TABS + "\u2028",
    "```" + TABS + "!\nStatus: done\n```",
  ])("reads a 50,000-blank line in at most 50 ms (%#)", (report) => {
    const start = performance.now();
    statutDeclare(report);
    verdictDeclare(report);
    expect(performance.now() - start).toBeLessThanOrEqual(50);
  });
});
