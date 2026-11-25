// SPDX-License-Identifier: MIT
/** packages/fichiers/test/silent-failures.test.ts — failures that used to vanish are traced without secrets and keep their fail-closed result. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal, journalStderr } from "@elpis/commun";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { connectorHosts } from "../src/git";
import { regleCouvre } from "../src/regle-git";
import { warnNameOnly, warnUnlessMissing } from "../src/trace";
import { locksBase } from "../src/verrou-ecriture";

let tmp = "";
let warnings: string[] = [];

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "elpis-files-silent-"));
  warnings = [];
  brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warnings.push(a.join(" ")) }));
});

afterEach(() => {
  brancherJournal(null);
  vi.unstubAllEnvs();
  rmSync(tmp, { recursive: true, force: true });
});

describe("trace helpers", () => {
  it("warnNameOnly keeps the message out of the log", () => {
    warnNameOnly("[test] name-only", new Error("token=SECRET123 https://u:p@host/"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain("SECRET123");
  });

  it("warnUnlessMissing is silent for ENOENT and warns otherwise", () => {
    warnUnlessMissing("[test] missing", Object.assign(new Error("gone"), { code: "ENOENT" }));
    expect(warnings).toEqual([]);
    warnUnlessMissing("[test] denied", Object.assign(new Error("denied"), { code: "EACCES" }));
    expect(warnings).toHaveLength(1);
  });
});

describe("failures that fail closed", () => {
  it("connector hosts unavailable: no host is allowed, and the failure is logged without its text", async () => {
    const source = {
      gitCredential: async () => null,
      connectorScopes: async () => [],
      connectorHosts: async (): Promise<string[]> => {
        throw new Error("core unreachable password=SECRET123");
      },
    };
    const hosts = await connectorHosts(source, { user_id: 1, username: "alice" });
    expect(hosts.size).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain("SECRET123");
  });

  it("a repository url that cannot be parsed is not covered by any rule, quietly (expected refusal)", () => {
    expect(regleCouvre({ acces: "servers", portees: [] }, "not a url")).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("a write-lock folder that does not exist yet still resolves, quietly", () => {
    vi.stubEnv("APP_SANDBOX_DIR", path.join(tmp, "absent"));
    expect(locksBase()?.endsWith(path.join("absent", ".write_locks"))).toBe(true);
    expect(warnings).toEqual([]);
  });
});
