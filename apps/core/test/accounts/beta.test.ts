// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/beta.test.ts — beta features: the admin's switch (`features.<id>`, on by default), the account's choice (the entry's default), an unreadable choice read as none. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import type { BetaFeature, BetaRegistry, BetaStatus } from "@elpis/contracts";
import { afterAll, describe, expect, it } from "vitest";

import { betaState, isBetaActive } from "../../src/accounts/beta";

const FAKE = {
  fake: { accountDefault: true },
  shy: { accountDefault: false },
} as const satisfies BetaRegistry;
const id = (name: string): BetaFeature => name as BetaFeature;
const stateOf = (raw: unknown): Record<string, BetaStatus> => betaState(raw, 1, FAKE);

const dir = mkdtempSync(join(tmpdir(), "elpis-beta-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function withConfig<T>(content: unknown, f: () => T): T {
  const path = join(dir, `config-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(path, JSON.stringify(content));
  const restore = overrideConfig({ CONFIG_JSON_PATH: path });
  invalidateConfigCache();
  try {
    return f();
  } finally {
    restore();
    invalidateConfigCache();
  }
}

describe("beta features of an account", () => {
  it("only the features of the registry have a state; one it does not list is off", () => {
    withConfig({}, () => {
      expect(betaState(undefined, 1)).toEqual({ approvals: { available: true, enabled: false } });
      expect(isBetaActive(undefined, 1, id("fake"))).toBe(false);
    });
  });

  it("available by default, enabled as the entry says; the account's choice wins over the entry", () => {
    withConfig({}, () => {
      expect(betaState(undefined, 1, FAKE)).toEqual({
        fake: { available: true, enabled: true },
        shy: { available: true, enabled: false },
      });
      expect(betaState({ fake: false, shy: true }, 1, FAKE)).toEqual({
        fake: { available: true, enabled: false },
        shy: { available: true, enabled: true },
      });
      expect(isBetaActive({ fake: false }, 1, id("fake"), FAKE)).toBe(false);
      expect(isBetaActive(undefined, 1, id("fake"), FAKE)).toBe(true);
      expect(isBetaActive(undefined, 1, id("shy"), FAKE)).toBe(false);
    });
  });

  it("the admin's switch off wins over the account's choice", () => {
    withConfig({ features: { fake: false } }, () => {
      expect(stateOf({ fake: true })["fake"]).toEqual({ available: false, enabled: true });
      expect(isBetaActive({ fake: true }, 1, id("fake"), FAKE)).toBe(false);
      expect(isBetaActive(undefined, null, id("fake"), FAKE)).toBe(false);
    });
  });

  it("without an account, the entry's default applies", () => {
    withConfig({}, () => {
      expect(isBetaActive(undefined, null, id("fake"), FAKE)).toBe(true);
      expect(isBetaActive(undefined, null, id("shy"), FAKE)).toBe(false);
    });
  });

  it("an unreadable choice is read as none: the entry's default applies", () => {
    withConfig({}, () => {
      for (const raw of [{ fake: "yes" }, { unknown: true }, "text"])
        expect(stateOf(raw)["fake"]).toEqual({ available: true, enabled: true });
    });
  });
});
