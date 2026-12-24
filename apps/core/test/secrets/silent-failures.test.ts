// SPDX-License-Identifier: MIT
/** apps/core/test/secrets/silent-failures.test.ts — an invalid stored scope stays empty (closed) and is warned about. */
import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parseJsonObject } from "../../src/secrets/scope";
import { porteeDe } from "../../src/secrets/stockage";
import type { LigneSecret } from "../../src/secrets/stockage";

describe("vault stored scopes", () => {
  let avertissements: string[];

  beforeEach(() => {
    avertissements = [];
    brancherJournal(() => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (...a: unknown[]) => void avertissements.push(a.join(" ")),
      error: () => undefined,
    }));
  });

  afterEach(() => brancherJournal(null));

  it("an origin-scoped secret with an invalid stored scope reads as an empty scope, with a warning", () => {
    const ligne = {
      kind: "http-auth",
      scope_json: '{"origins": []}',
      user_id: null,
      name: "x",
    } as unknown as LigneSecret;
    expect(porteeDe(ligne)).toEqual({});
    expect(avertissements.join("\n")).toContain("[vault] stored scope invalid");
  });

  it("stored JSON that does not parse reads as an empty object", () => {
    expect(parseJsonObject("{pas du json")).toEqual({});
    expect(parseJsonObject(null)).toEqual({});
  });
});
