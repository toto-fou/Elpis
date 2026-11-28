// SPDX-License-Identifier: MIT
/** apps/core/test/git/error-outcomes.test.ts — the text `httpJson` answers for an address that does not read. */
import { describe, expect, it } from "vitest";

import { httpJson } from "../../src/git/http";

describe("httpJson with an address that does not read", () => {
  it.each([
    ["https://h:abc/x", "Invalid URL: Port could not be cast to integer value as 'abc'"],
    ["https://h:99999/x", "Invalid URL: Port out of range 0-65535"],
    ["https://[::1/x", "blocked: malformed_url"],
  ])("%s", async (url, error) => {
    expect(await httpJson(url, {})).toEqual({ ok: false, status: 0, error });
  });
});
