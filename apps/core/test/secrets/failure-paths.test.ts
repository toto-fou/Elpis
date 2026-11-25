// SPDX-License-Identifier: MIT
/** apps/core/test/secrets/failure-paths.test.ts — a failing column lookup makes the vault key resolution refuse instead of laying a fallback key. */
import type { Executeur } from "@elpis/db";
import type * as SecuriteModule from "@elpis/securite";
import { describe, expect, it, vi } from "vitest";

const chargerCleCoffre = vi.hoisted(() => vi.fn());

vi.mock("@elpis/securite", async (original) => ({
  ...(await original<typeof SecuriteModule>()),
  cleCoffre: () => null,
  chargerCleCoffre,
}));

import { cleDeChiffrement } from "../../src/secrets/stockage";

describe("cleDeChiffrement", () => {
  it("no current key and a failing PRAGMA: the error surfaces and no fallback key is created", async () => {
    const x = {
      dialecte: "sqlite",
      get: () => Promise.resolve({ n: 0 }),
      all: (sql: string) => Promise.reject(new Error(`failed: ${sql}`)),
    } as unknown as Executeur;
    await expect(cleDeChiffrement(x)).rejects.toThrow(/PRAGMA table_info/u);
    expect(chargerCleCoffre).not.toHaveBeenCalled();
  });
});
