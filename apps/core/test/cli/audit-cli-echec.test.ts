// SPDX-License-Identifier: MIT
/** apps/core/test/cli/audit-cli-echec.test.ts — a failed CLI audit write is reported on stderr with its event name; the exit code is unchanged. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@elpis/security", async (original) => ({
  ...(await original<object>()),
  auditEvent: () => {
    throw new Error("disk full");
  },
}));

import { withCliAudit } from "../../src/cli/log-cli";

let dossier = "";

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dossier, { recursive: true, force: true });
});

describe("avecAuditCli", () => {
  it("an audit write failure names the event on stderr and keeps the command's exit code", async () => {
    dossier = mkdtempSync(join(tmpdir(), "silent-audit-cli-"));
    const ecrit: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation(((t: string) => {
      ecrit.push(String(t));
      return true;
    }) as typeof process.stderr.write);
    const code = await withCliAudit(
      "vault.key.rekeyed",
      async (retenir) => {
        retenir({ ok: true });
        return 0;
      },
      { env: { ELPIS_AUDIT_DIR: dossier }, osUser: "tester" },
    );
    expect(code).toBe(0);
    expect(ecrit.join("")).toContain("vault.key.rekeyed not written");
    expect(ecrit.join("")).not.toContain("disk full");
  });
});
