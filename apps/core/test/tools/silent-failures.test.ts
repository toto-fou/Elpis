// SPDX-License-Identifier: MIT
/** apps/core/test/tools/silent-failures.test.ts — tool-side failures that used to vanish are traced; an absent record stays silent. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { serviceJoignable, urlSansSecret } from "../../src/tools/mcp/clients";
import { toolTraits } from "../../src/tools/traits";
import { peekTs } from "../../src/tools/builtin/task/magasin-reprise";
import { chargerPrecedente } from "../../src/tools/todo/ecriture";
import type { DependancesTodo } from "../../src/tools/todo/ecriture";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));

afterEach(() => warn.mockClear());

const messages = (): string[] => warn.mock.calls.map((c) => String(c[0]));

const enPanne = (): DependancesTodo => ({
  idUtilisateur: () => Promise.reject(new Error("db down")),
  lireTodos: () => Promise.reject(new Error("db down")),
  ecrireTodos: () => Promise.resolve(false),
});

describe("todo store", () => {
  it("traces an unreadable previous list and starts empty", async () => {
    await expect(chargerPrecedente(enPanne(), 1, "chat-1")).resolves.toEqual([]);
    expect(messages().some((m) => m.includes("[todo] previous list unreadable"))).toBe(true);
  });
});

describe("task resume store", () => {
  it("stays silent for a record that does not exist", () => {
    const racine = mkdtempSync(path.join(tmpdir(), "elpis-silent-"));
    process.env["ELPIS_TASK_RESUME_DIR"] = path.join(racine, "store");
    try {
      expect(peekTs("alice", "child-1")).toBeNull();
      expect(messages()).toEqual([]);
    } finally {
      delete process.env["ELPIS_TASK_RESUME_DIR"];
      rmSync(racine, { recursive: true, force: true });
    }
  });
});

describe("malformed inputs", () => {
  it("a malformed or non-string MCP server URL does not throw", async () => {
    expect(urlSansSecret("http://[bad")).toBe("(url illisible)");
    expect(urlSansSecret(undefined as never)).toBe("(url illisible)");
    await expect(serviceJoignable("http://[::1")).resolves.toBe(false);
  });

  it("unreadable tool policy gives restrictive traits and a trace", () => {
    const outil = new Proxy(
      {},
      {
        get(): never {
          throw new Error("boom");
        },
      },
    );
    const t = toolTraits("some_tool", outil);
    expect(t.readOnly).toBe(false);
    expect(t.mutates).toBe(true);
    expect(messages().some((m) => m.includes("[tools] tool policy unreadable"))).toBe(true);
  });
});
