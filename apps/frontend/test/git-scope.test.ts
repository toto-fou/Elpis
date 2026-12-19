// SPDX-License-Identifier: MIT
/** apps/frontend/test/git-scope.test.ts — what a Git account applies to as shown and offered, and the servers of a local network. */
import { describe, expect, it } from "vitest";

import { accountTarget, isPrivateHost, scopeLevels } from "../src/utils/git-scope";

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

  it.each([
    ["localhost:3000", true],
    ["forge.lan", true],
    ["git.corp:8443", true],
    ["10.2.3.4", true],
    ["192.168.50.20:3000", true],
    ["172.20.0.1", true],
    ["[::1]:3000", true],
    ["[fd00::1]", true],
    ["github.com", false],
    ["git.example.org:8443", false],
    ["8.8.8.8", false],
    ["172.32.0.1", false],
    ["[2001:db8::1]", false],
    ["", false],
  ])("%j on a local network: %j", (host, expected) => {
    expect(isPrivateHost(host)).toBe(expected);
  });
});
