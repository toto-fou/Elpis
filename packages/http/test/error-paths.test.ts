// SPDX-License-Identifier: MIT
/** packages/http/test/error-paths.test.ts — former silent failures: log hook failure reported once, absent capath traced. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installerCrochetJournal, Journal } from "../src/journal";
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

  it("a capath folder that does not exist yields no certificates", () => {
    const missing = path.join(mkdtempSync(path.join(tmpdir(), "tls-")), "nope");
    try {
      expect(autoritesTls({ SSL_CERT_DIR: missing })).toEqual([]);
    } finally {
      rmSync(path.dirname(missing), { recursive: true, force: true });
    }
  });
});
