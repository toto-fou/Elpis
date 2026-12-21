// SPDX-License-Identifier: MIT
/** apps/core/test/git/error-paths.test.ts — git: failures that used to vanish are logged, expected ones stay quiet. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";
import type { Base, Executeur } from "@elpis/db";

import { bumpLastUsed } from "../../src/git/connectors";
import { importLegacyGitCredentials } from "../../src/git/resolver";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
afterEach(() => warn.mockClear());

const broken = new Proxy({}, { get: () => () => Promise.reject(new Error("db down")) }) as unknown as Base;
const acteur = { userId: 1, username: "alice" };

describe("git error paths", () => {
  it("a sandbox credentials file that is not JSON imports nothing, quietly", async () => {
    expect(await importLegacyGitCredentials(broken, 1, Buffer.from("not json"), acteur)).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });
  it("an import that fails after parsing returns -1 and logs the cause", async () => {
    const donnees = Buffer.from(JSON.stringify({ github: { token: "x", user: "u" } }));
    expect(await importLegacyGitCredentials(broken, 1, donnees, acteur)).toBe(-1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[git] sandbox file import: Error: db down"));
  });
  it("hostile agent-written files import nothing and never raise", async () => {
    const profond = "[".repeat(20_000) + "]".repeat(20_000);
    const grand = JSON.stringify({ github: { token: "x" } }).replace('"x"', `"x", "n": ${"9".repeat(5000)}`);
    for (const brut of [
      Buffer.from([0xff]),
      profond,
      `{"a":${profond}}`,
      `{"github":{"token":"x","n":${"9".repeat(5000)}}}`,
      grand,
    ]) {
      await expect(
        importLegacyGitCredentials(broken, 1, Buffer.from(brut), acteur),
      ).resolves.toBeLessThanOrEqual(0);
    }
  });
  it("a failed last_used update is logged and never throws", async () => {
    const x = { run: () => Promise.reject(new Error("locked")) } as unknown as Executeur;
    await expect(bumpLastUsed(x, 1)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("[git] connector last_used update: Error: locked"),
    );
  });
});
