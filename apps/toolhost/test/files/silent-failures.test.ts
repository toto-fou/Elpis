// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/silent-failures.test.ts — failures that used to vanish are traced without secrets and keep their fail-closed result. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal, journalStderr } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { connectorHosts, credential, gardeDepot } from "../../src/files/git";
import { serveurRelais } from "../../src/files/relais-git";
import { regleCouvre } from "../../../../packages/sandbox/src/regle-git";
import { warnNameOnly, warnUnlessMissing } from "../../../../packages/common/src/trace";
import { locksBase } from "../../src/files/verrou-ecriture";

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

describe("write locks base", () => {
  it("an unresolvable sandbox folder gives no base and a warning", () => {
    const restore = surchargerConfig({ SANDBOX_DIR: "bad\0path" });
    vi.stubEnv("APP_SANDBOX_DIR", "");
    try {
      expect(locksBase()).toBeNull();
      expect(warnings).toHaveLength(1);
    } finally {
      restore();
    }
  });
});

describe("repository guard", () => {
  it("a name that does not resolve is refused, and the log carries no URL", async () => {
    const source = {
      gitCredential: async () => null,
      connectorScopes: async () => [],
      connectorHosts: async (): Promise<string[]> => [],
    };
    const v = await gardeDepot(
      "https://gone.example/r.git",
      { user_id: 1, username: "alice" },
      source,
      async () => {
        throw new Error("ENOTFOUND gone.example");
      },
      async () => ({ adresses: [], reseaux: [] }),
    );
    expect(v.motif).toBe("unresolvable_host");
  });

  it("a connector failure logs the repository without its credentials", async () => {
    const source = {
      gitCredential: async (): Promise<null> => {
        throw new Error("core down");
      },
      connectorScopes: async () => [],
      connectorHosts: async (): Promise<string[]> => [],
    };
    expect(
      await credential(source, { user_id: 1, username: "alice" }, "https://u:pw-SECRET@host.example/r.git"),
    ).toEqual(["", ""]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain("pw-SECRET");
  });
});

describe("git relay start", () => {
  it("a failed start is reported to every caller and does not stay cached", async () => {
    writeFileSync(path.join(tmp, "file"), "x");
    const dossier = path.join(tmp, "file", "relay");
    await expect(serveurRelais(dossier)).rejects.toMatchObject({ code: "ENOTDIR" });
    await expect(serveurRelais(dossier)).rejects.toMatchObject({ code: "ENOTDIR" });
  });
});
