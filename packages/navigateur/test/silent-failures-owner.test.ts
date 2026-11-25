// SPDX-License-Identifier: MIT
/** packages/navigateur/test/silent-failures-owner.test.ts — a failing session-owner lookup is traced and the session is refused. */
import { brancherJournal, journalStderr } from "@elpis/commun";
import { afterEach, describe, expect, it, vi } from "vitest";

import type * as Session from "../src/session";

vi.mock("../src/session", async (original) => ({
  ...(await original<typeof Session>()),
  getPwSessionOwner: () => Promise.reject(new Error("db down token=SECRET123")),
}));

import { refusSessionDAutrui } from "../src/client";

afterEach(() => brancherJournal(null));

describe("refusSessionDAutrui", () => {
  it("refuses when the owner lookup fails and logs the class only", async () => {
    const warnings: string[] = [];
    brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warnings.push(a.join(" ")) }));
    const refus = await refusSessionDAutrui("sid-unknown-1", "alice");
    expect(refus).not.toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain("SECRET123");
  });
});
