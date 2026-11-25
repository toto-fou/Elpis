// SPDX-License-Identifier: MIT
/** packages/outils-mcp/test/silent-failures.test.ts — failures that used to vanish are traced and keep their documented fallback. */
import { brancherJournal, journalStderr } from "@elpis/commun";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { unicodeTwinWarning } from "../src/boite";
import { warnUnlessAbsent } from "../src/absence";
import { decoderCurseur } from "../src/serveur";

let warnings: string[] = [];

beforeEach(() => {
  warnings = [];
  brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warnings.push(a.join(" ")) }));
});

afterEach(() => {
  brancherJournal(null);
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("environment limits", () => {
  it("an unreadable value falls back to the default and is logged", async () => {
    vi.stubEnv("MCP_TOOL_RATE_LIMIT_RPS", "not-a-number");
    vi.resetModules();
    const commun = await import("@elpis/commun");
    commun.brancherJournal((d) => ({
      ...commun.journalStderr(d),
      warn: (...a: unknown[]) => warnings.push(a.join(" ")),
    }));
    const limites = await import("../src/limites");
    expect(limites.RATE_RPS).toBe(20);
    expect(warnings.some((w) => w.includes("MCP_TOOL_RATE_LIMIT_RPS"))).toBe(true);
  });
});

describe("filesystem probes", () => {
  it("warnUnlessAbsent is silent for a missing path and warns for other failures", () => {
    warnUnlessAbsent("[test] absent", Object.assign(new Error("gone"), { code: "ENOENT" }));
    expect(warnings).toEqual([]);
    warnUnlessAbsent("[test] denied", Object.assign(new Error("denied"), { code: "EACCES" }));
    expect(warnings).toHaveLength(1);
  });

  it("the unicode twin check on a missing path stays silent and returns no warning text", () => {
    expect(unicodeTwinWarning("/nonexistent/elpis-x/y", "/nonexistent/elpis-x")).toBeNull();
    expect(warnings).toEqual([]);
  });
});

describe("cursor decoding", () => {
  it("an invalid cursor is still a protocol error", () => {
    expect(() => decoderCurseur("!!!!")).toThrow();
  });
});
