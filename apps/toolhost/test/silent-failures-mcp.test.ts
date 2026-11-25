// SPDX-License-Identifier: MIT
/** apps/toolhost/test/silent-failures-mcp.test.ts — error paths of the MCP tools that used to swallow failures: each is traced and keeps its fallback. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal } from "@elpis/commun";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ userIdFor: vi.fn(), currentSession: vi.fn() }));
vi.mock("@elpis/securite", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  userIdFor: mocks.userIdFor,
}));
vi.mock("@elpis/fichiers", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  currentSession: mocks.currentSession,
}));

import { poserCertificat } from "../src/mcp/browser/bac";
import { statsLignes, uidFor } from "../src/mcp/changements";
import { noterDeplacement, noterEcriture } from "../src/mcp/fs/acces";
import { oublierPurges, purgerAuBesoin } from "../src/mcp/shell/outil";
import { redactedCause } from "../src/redacted-cause";

const warn = vi.fn();
let racine = "";

beforeEach(() => {
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
  racine = mkdtempSync(path.join(tmpdir(), "elpis-silent-mcp-"));
});

afterEach(() => {
  brancherJournal(null);
  warn.mockReset();
  mocks.userIdFor.mockReset();
  mocks.currentSession.mockReset();
  oublierPurges();
  rmSync(racine, { recursive: true, force: true });
});

const logged = (): string => warn.mock.calls.map((c) => String(c[0])).join("\n");

describe("redactedCause", () => {
  it("keeps the name and code, withholds the message", () => {
    const e = Object.assign(new Error("open '/home/other/secret.txt'"), { code: "EACCES" });
    const r = redactedCause(e);
    expect(r.message).not.toContain("/home/other");
    expect(r).toMatchObject({ name: "Error", code: "EACCES" });
    expect(redactedCause("boom").name).toBe("non-error");
  });
});

describe("poserCertificat", () => {
  it("is silent for an absent file", () => {
    expect(poserCertificat(path.join(racine, "ca.pem"), "PEM")).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
  it("traces an unexpected read failure without leaking the path, then replaces the file", () => {
    const parent = path.join(racine, "not-a-dir");
    writeFileSync(parent, "x");
    expect(() => poserCertificat(path.join(parent, "ca.pem"), "PEM")).toThrow();
    expect(logged()).toContain("browser: reading the installed certificate");
    expect(logged()).toContain("ENOTDIR");
    expect(logged()).not.toContain(racine);
  });
});

describe("statsLignes", () => {
  it("returns null for binary content", () => {
    expect(statsLignes(new Uint8Array([0xff, 0xfe, 0xfd]), new TextEncoder().encode("a\n"))).toBeNull();
  });
  it("counts lines of text", () => {
    const t = (s: string): Uint8Array => new TextEncoder().encode(s);
    expect(statsLignes(t("a\n"), t("a\nb\n"))).toEqual([1, 0]);
  });
});

describe("uidFor", () => {
  it("returns null and traces when the account lookup fails", async () => {
    mocks.userIdFor.mockRejectedValue(new Error("db down"));
    await expect(uidFor("alice")).resolves.toBeNull();
    expect(logged()).toContain("changes: resolving the account id");
  });
  it("returns the id on success", async () => {
    mocks.userIdFor.mockResolvedValue(7);
    await expect(uidFor("alice")).resolves.toBe(7);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("history notes never block a write", () => {
  const esp = { uid: 5 } as never;
  it("noterEcriture traces a history failure and resolves", async () => {
    mocks.currentSession.mockRejectedValue(new Error("history locked: /home/other/x"));
    await expect(noterEcriture(esp, "a.txt", null, null)).resolves.toBeUndefined();
    expect(logged()).toContain("fs: recording the write in the history");
    expect(logged()).not.toContain("/home/other");
  });
  it("noterDeplacement traces a history failure and resolves", async () => {
    mocks.currentSession.mockRejectedValue(new Error("history locked"));
    await expect(noterDeplacement(esp, "a", "b")).resolves.toBeUndefined();
    expect(logged()).toContain("fs: recording the move in the history");
  });
});

describe("purgerAuBesoin", () => {
  it("traces a purge failure and resolves", async () => {
    const appuis = { purger: () => Promise.reject(new Error("purge failed")) } as never;
    await expect(purgerAuBesoin(appuis, 7, "dave")).resolves.toBeUndefined();
    expect(logged()).toContain("shell: disk purge");
  });
});
