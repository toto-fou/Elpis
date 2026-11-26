// SPDX-License-Identifier: MIT
/** apps/core/test/relay/error-paths.test.ts — relay: an unreadable host manifest or placement table is logged, never taken for "no host" in silence. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";
import type { Base } from "@elpis/db";

import { remplacerBase } from "../../src/base";
import { isLoopback, lireHotes, oublierHotes, sandboxHostFor } from "../../src/relay/hotes";
import { countsByHost, placementOf } from "../../src/relay/placement";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));

const dossier = mkdtempSync(join(tmpdir(), "elpis-relay-errors-"));
const precedent = process.env["APP_MCP_MANIFEST"];

function manifeste(contenu: string): void {
  const chemin = join(dossier, `mcp-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(chemin, contenu, "utf-8");
  process.env["APP_MCP_MANIFEST"] = chemin;
  oublierHotes();
}

beforeEach(() => oublierHotes());
afterEach(() => {
  warn.mockClear();
  remplacerBase(undefined);
});
afterAll(() => {
  if (precedent === undefined) delete process.env["APP_MCP_MANIFEST"];
  else process.env["APP_MCP_MANIFEST"] = precedent;
  oublierHotes();
  rmSync(dossier, { recursive: true, force: true });
});

describe("host manifest", () => {
  it("a missing manifest declares no host, quietly", async () => {
    process.env["APP_MCP_MANIFEST"] = join(dossier, "absent.json");
    expect(lireHotes().hotes.size).toBe(0);
    expect(await sandboxHostFor(null, false)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });
  it("a manifest that is not JSON declares no host and is logged", async () => {
    manifeste("{ not json");
    expect(lireHotes().hotes.size).toBe(0);
    expect(await sandboxHostFor(null, false)).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[relay] hosts manifest unreadable"));
  });
});

describe("loopback test", () => {
  it("treats an unparsable URL as local without raising", () => {
    expect(isLoopback("http://[::1")).toBe(true);
    expect(isLoopback("https://tools.example.org")).toBe(false);
  });
});

describe("placement table", () => {
  const broken = {
    get: () => Promise.reject(new Error("db down")),
    all: () => Promise.reject(new Error("db down")),
  } as unknown as Base;
  it("logs a failing placement read and count", async () => {
    remplacerBase(broken);
    expect(await placementOf(1)).toBeNull();
    expect((await countsByHost()).size).toBe(0);
    const lignes = warn.mock.calls.map((c) => String(c[0]));
    expect(lignes).toContainEqual(expect.stringContaining("[relay] placement read: Error: db down"));
    expect(lignes).toContainEqual(expect.stringContaining("[relay] placement counts read: Error: db down"));
  });
});
