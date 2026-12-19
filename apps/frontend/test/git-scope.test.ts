// SPDX-License-Identifier: MIT
/** apps/frontend/test/git-scope.test.ts — what a Git account applies to, as shown and as offered. */
import { describe, expect, it } from "vitest";

import { accountTarget, scopeLevels } from "../src/utils/git-scope";

describe("scope of a Git account", () => {
  it("is shown as a server or a server and a path", () => {
    expect(accountTarget({ host: "github.com", path: "" })).toBe("github.com");
    expect(accountTarget({ host: "github.com", path: null })).toBe("github.com");
    expect(accountTarget({ host: "github.com", path: "acme/api" })).toBe("github.com/acme/api");
  });

  it("is offered from the whole server down to the repository", () => {
    expect(scopeLevels("g/sub/repo")).toEqual(["", "g", "g/sub", "g/sub/repo"]);
    expect(scopeLevels(null)).toEqual([""]);
    expect(scopeLevels("")).toEqual([""]);
  });
});
