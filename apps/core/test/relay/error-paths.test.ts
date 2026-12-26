// SPDX-License-Identifier: MIT
/** apps/core/test/relay/error-paths.test.ts — relay: an unreadable host manifest or placement table is logged, never taken for "no host" in silence. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";
import { forgetManifest } from "@elpis/mcp";
import type { Base } from "@elpis/db";

import { remplacerBase } from "../../src/base";
import { isLoopback, lireHotes, sandboxHostFor } from "../../src/relay/hotes";
import { countsByHost, placementOf } from "../../src/relay/placement";

const warn = vi.fn();
const error = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error }));

const dossier = mkdtempSync(join(tmpdir(), "elpis-relay-errors-"));
const precedent = process.env["APP_MCP_MANIFEST"];

function manifeste(contenu: string): void {
  const chemin = join(dossier, `mcp-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(chemin, contenu, "utf-8");
  process.env["APP_MCP_MANIFEST"] = chemin;
  forgetManifest();
}

beforeEach(() => forgetManifest());
afterEach(() => {
  warn.mockClear();
  error.mockClear();
  remplacerBase(undefined);
});
afterAll(() => {
  if (precedent === undefined) delete process.env["APP_MCP_MANIFEST"];
  else process.env["APP_MCP_MANIFEST"] = precedent;
  forgetManifest();
  rmSync(dossier, { recursive: true, force: true });
});

describe("host manifest", () => {
  it("an unreadable named host stops the resolution instead of handing over to another host", async () => {
    manifeste(
      JSON.stringify({
        mcpServers: { t: { url: "http://h/mcp", "x-elpis": { role: "toolhost", families: ["fs"] } } },
        toolHosts: { main: { url: "http://main", token: 5 }, other: { url: "http://other", token: "t" } },
        placement: { host: "main" },
      }),
    );
    expect(lireHotes().unreadable.has("main")).toBe(true);
    expect(await sandboxHostFor(null, false)).toBeNull();
  });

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
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining(
        ".json unreadable: Expected property name or '}' in JSON at position 2 (line 1 column 3): falling back to the former configuration",
      ),
    );
  });
});

describe("loopback test", () => {
  it("treats an unparsable URL as not local without raising", () => {
    expect(isLoopback("http://[::1")).toBe(false);
    expect(isLoopback("https://tools.example.org")).toBe(false);
  });
});

describe("placement table", () => {
  const broken = {
    get: () => Promise.reject(new Error("db down")),
    all: () => Promise.reject(new Error("db down")),
    run: vi.fn(() => Promise.resolve({})),
  } as unknown as Base;
  it("a failing placement read or count raises instead of reading as no assignment", async () => {
    remplacerBase(broken);
    await expect(placementOf(1)).rejects.toThrow("db down");
    await expect(countsByHost()).rejects.toThrow("db down");
  });
  it("never overwrites a placement when the table cannot be read", async () => {
    manifeste(
      JSON.stringify({
        mcpServers: {},
        sandboxHosts: { a: { url: "http://a.lan:1", token: "t" }, b: { url: "http://b.lan:1", token: "t" } },
        placement: { strategy: "by_user", host: "a" },
      }),
    );
    remplacerBase(broken);
    expect(await sandboxHostFor(1)).toBeNull();
    expect(await sandboxHostFor(1, false)).toBeNull();
    expect((broken as unknown as { run: ReturnType<typeof vi.fn> }).run).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("[relay] placement unreadable"));
  });
});
