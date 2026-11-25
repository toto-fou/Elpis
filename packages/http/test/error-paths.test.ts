// SPDX-License-Identifier: MIT
/** packages/http/test/error-paths.test.ts — former silent failures: log hook failure reported once, absent capath traced. */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installerCrochetJournal, Journal, journalRacine } from "../src/journal";
import { autoritesTls } from "../src/tls";

afterEach(() => {
  installerCrochetJournal(null);
  vi.restoreAllMocks();
});

describe("http error paths", () => {
  it("a failing log hook is reported once on stderr and never blocks the line", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    installerCrochetJournal(() => {
      throw new Error("hook broke");
    });
    const lines: string[] = [];
    const log = new Journal({ niveau: "info", sortie: (l) => lines.push(l) });
    log.info("one");
    log.info("two");
    expect(lines).toHaveLength(2);
    const reports = stderr.mock.calls.filter(([m]) => String(m).includes("log hook failed"));
    expect(reports).toHaveLength(1);
  });

  it("a capath folder that does not exist yields no certificates and is traced at debug", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const avant = journalRacine.level;
    journalRacine.level = "debug";
    const missing = path.join(mkdtempSync(path.join(tmpdir(), "tls-")), "nope");
    try {
      expect(autoritesTls({ SSL_CERT_DIR: missing })).toEqual([]);
      expect(
        stderr.mock.calls.some(([m]) => String(m).includes("DEBUG") && String(m).includes("ENOENT")),
      ).toBe(true);
    } finally {
      journalRacine.level = avant;
      rmSync(path.dirname(missing), { recursive: true, force: true });
    }
  });

  it("an unreadable capath certificate is warned and skipped", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const dir = mkdtempSync(path.join(tmpdir(), "tls-"));
    try {
      mkdirSync(path.join(dir, "abcdef01.0"));
      expect(autoritesTls({ SSL_CERT_DIR: dir })).toEqual([]);
      expect(
        stderr.mock.calls.some(([m]) => String(m).includes("WARNING") && String(m).includes("EISDIR")),
      ).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a log value that cannot be serialised never throws", () => {
    const lines: string[] = [];
    const log = new Journal({ niveau: "info", sortie: (l) => lines.push(l) });
    const bad: Record<string, unknown> = {
      toString: () => {
        throw new Error("no string");
      },
    };
    bad["self"] = bad;
    expect(() => log.info({ v: bad }, "msg")).not.toThrow();
    expect(lines.join("\n")).toContain("msg");
  });

  it("the hook failure is reported again after a hook is reinstalled", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const log = new Journal({ niveau: "info", sortie: () => undefined });
    for (let i = 0; i < 2; i++) {
      installerCrochetJournal(() => {
        throw new Error("x");
      });
      log.info("a");
      log.info("b");
    }
    expect(stderr.mock.calls.filter(([m]) => String(m).includes("log hook failed"))).toHaveLength(2);
  });
});
