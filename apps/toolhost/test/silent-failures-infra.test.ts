// SPDX-License-Identifier: MIT
/** apps/toolhost/test/silent-failures-infra.test.ts — error paths of the sandbox, files, office and terminal code that used to swallow failures: each keeps its fallback and leaves a trace without paths. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal } from "@elpis/commun";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lireFichierJeton } from "../src/config";
import { RAPPEL_ABSENT } from "../src/fichiers/commun";
import { bornee, espaceLibre, quotaOctetsImport, remplissageVolume } from "../src/fichiers/quota";
import { isJsonParseError } from "../src/json-error";
import { countPdfPages, readLogTail } from "../src/office/conversion";
import { fallbackUnlessAbsent, warnUnlessAbsent } from "../src/redacted-cause";
import { ptyMaxParCompte } from "../src/terminal/pty";
import { quotaOctets } from "../src/terminal/quota";
import { SessionsTerminal } from "../src/terminal/sessions";

const warn = vi.fn();
let racine = "";

beforeEach(() => {
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
  racine = mkdtempSync(path.join(tmpdir(), "elpis-silent-infra-"));
});

afterEach(() => {
  brancherJournal(null);
  warn.mockReset();
  rmSync(racine, { recursive: true, force: true });
});

const logged = (): string => warn.mock.calls.map((c) => String(c[0])).join("\n");
const absent = (): string => path.join(racine, "missing");

describe("warnUnlessAbsent", () => {
  it("stays quiet for ENOENT and traces anything else without the message", () => {
    warnUnlessAbsent("t: absent", Object.assign(new Error("open /home/x"), { code: "ENOENT" }));
    expect(warn).not.toHaveBeenCalled();
    warnUnlessAbsent("t: denied", Object.assign(new Error("open /home/other/x"), { code: "EACCES" }));
    expect(logged()).toContain("t: denied");
    expect(logged()).toContain("EACCES");
    expect(logged()).not.toContain("/home/other");
  });
  it("fallbackUnlessAbsent yields the fallback", async () => {
    await expect(Promise.reject(new Error("boom")).catch(fallbackUnlessAbsent("t: fb", 7))).resolves.toBe(7);
    expect(logged()).toContain("t: fb");
  });
});

describe("isJsonParseError", () => {
  it("recognises parse failures only", () => {
    let failure: unknown;
    try {
      JSON.parse("{");
    } catch (e) {
      failure = e;
    }
    expect(isJsonParseError(failure)).toBe(true);
    expect(isJsonParseError(new TypeError("x"))).toBe(false);
    expect(isJsonParseError("x")).toBe(false);
  });
});

describe("config token file", () => {
  it("returns an empty token quietly when absent", () => {
    expect(lireFichierJeton(absent())).toBe("");
    expect(warn).not.toHaveBeenCalled();
  });
  it("traces an unreadable token file and never logs its path", () => {
    expect(lireFichierJeton(racine)).toBe("");
    expect(logged()).toContain("config: reading a token file");
    expect(logged()).not.toContain(racine);
  });
});

describe("files quota", () => {
  it("falls back to the default import quota and traces the failure", async () => {
    const rappel = { ...RAPPEL_ABSENT, quotaCompte: () => Promise.reject(new Error("core down")) };
    await expect(quotaOctetsImport(rappel, 1)).resolves.toBe(5120 * 1024 * 1024);
    expect(logged()).toContain("files: reading the account quota");
  });
  it("reports 0 free bytes and a null fill ratio for a missing volume, with a trace", () => {
    expect(espaceLibre(absent())).toBe(0);
    expect(remplissageVolume(absent())).toBeNull();
    expect(logged()).toContain("files: measuring free space");
    expect(logged()).toContain("files: measuring volume usage");
    expect(logged()).not.toContain(racine);
  });
  it("bornee yields null for a failing measurement and traces it", async () => {
    await expect(bornee(Promise.reject(new Error("du failed")), 50)).resolves.toBeNull();
    expect(logged()).toContain("files: bounded measurement failed");
  });
});

describe("office", () => {
  it("readLogTail is quiet for an absent log and traces an unreadable one", () => {
    expect(readLogTail(absent())).toBe("");
    expect(warn).not.toHaveBeenCalled();
    expect(readLogTail(racine)).toBe("");
    expect(logged()).toContain("office: reading the soffice log");
  });
  it("countPdfPages gives 0 for an absent file without a warning", async () => {
    await expect(countPdfPages(absent())).resolves.toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });
  it("countPdfPages counts the pages of a readable file", async () => {
    const pdf = path.join(racine, "a.pdf");
    writeFileSync(pdf, "/Type /Page\n/Type /Page\n");
    await expect(countPdfPages(pdf)).resolves.toBe(2);
  });
});

describe("terminal", () => {
  it("ptyMaxParCompte falls back on a malformed limit and rethrows anything else", () => {
    expect(ptyMaxParCompte({ PTY_MAX_PER_USER: "many" })).toBeGreaterThan(0);
    const hostile = {
      get PTY_MAX_PER_USER(): string {
        throw new RangeError("hostile");
      },
    } as unknown as NodeJS.ProcessEnv;
    expect(() => ptyMaxParCompte(hostile)).toThrow(RangeError);
  });
  it("quotaOctets falls back on the default quota and traces a failing database", async () => {
    await expect(quotaOctets(() => Promise.reject(new Error("db down")), 1)).resolves.toBe(
      5120 * 1024 * 1024,
    );
    expect(logged()).toContain("terminal: reading the quota");
  });
  it("session housekeeping never throws and traces its failures", async () => {
    const sessions = new SessionsTerminal(() => Promise.reject(new Error("db down")));
    await expect(sessions.toucher("sid")).resolves.toBeUndefined();
    await expect(sessions.purger()).resolves.toBe(0);
    expect(logged()).toContain("terminal: touching a session row");
    expect(logged()).toContain("terminal: purging abandoned sessions");
  });
});
