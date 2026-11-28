// SPDX-License-Identifier: MIT
/** packages/browser/test/error-outcomes.test.ts — the browser owner of a name that has no UTF-8 form is refused with the encoder's sentence. */
import { describe, expect, it } from "vitest";

import { pwOwner } from "../src/session";

describe("browser owner", () => {
  it("a name with a lone surrogate is refused, never turned into a shared owner", () => {
    expect(() => pwOwner("ali\ud800ce")).toThrow(
      "'utf-8' codec can't encode character: surrogates not allowed",
    );
    expect(() => pwOwner("\udfff")).toThrow("'utf-8' codec can't encode character: surrogates not allowed");
  });

  it("a name that needs the digest form is still readable", () => {
    expect(pwOwner("zoé")).toMatch(/^u_[0-9a-f]{32}$/u);
    expect(pwOwner("alice")).toBe("alice");
  });
});
