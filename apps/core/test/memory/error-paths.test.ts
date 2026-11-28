// SPDX-License-Identifier: MIT
/** apps/core/test/memory/error-paths.test.ts — memory: failures that used to vanish are logged, and only the expected ones fall back. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { brancherJournal, resetWarnThrottle } from "@elpis/common";
import type { Executeur } from "@elpis/db";

import {
  MarkdownStore,
  MemoryManager,
  MemoryProvider,
  memoryJournal,
  migrateLegacyMemory,
} from "../../src/memory";
import { CTX } from "../../src/context/config-contexte";
import { appendOrReport } from "../../src/memory/write-trace";
import { sessionMessageByRef, sessionSearchSnippets } from "../../src/memory/sessions";

const debug = vi.fn();
const warn = vi.fn();
brancherJournal(() => ({ debug, info: vi.fn(), warn, error: vi.fn() }));

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
afterEach(() => {
  debug.mockClear();
  warn.mockClear();
});

async function tmp(): Promise<string> {
  const d = await mkdtemp(path.join(os.tmpdir(), "elpis-memory-errors-"));
  dirs.push(d);
  return d;
}

class Failing extends MemoryProvider {
  readonly name = "failing";
  calls: string[] = [];
  override async shutdown(): Promise<void> {
    this.calls.push("shutdown");
    throw new Error("boom shutdown");
  }
  override async onMemoryWrite(): Promise<void> {
    this.calls.push("write");
    throw new Error("boom write");
  }
  override async onSessionEnd(): Promise<void> {
    this.calls.push("end");
    throw new Error("boom end");
  }
}

describe("memory manager hooks", () => {
  it("logs a failing provider hook and still reaches the next provider", async () => {
    const manager = new MemoryManager("alice");
    const failing = new Failing();
    const next = new Failing();
    Object.defineProperty(next, "name", { value: "next" });
    manager.register(failing).register(next);
    await manager.shutdown();
    await manager.onMemoryWrite("add", "memory", "x");
    await manager.onSessionEnd([]);
    expect(failing.calls).toEqual(["shutdown", "write", "end"]);
    expect(next.calls).toEqual(["shutdown", "write", "end"]);
    const labels = warn.mock.calls.map((c) => String(c[0]));
    expect(labels.some((l) => l.startsWith("[memory] shutdown(failing): Error: boom shutdown"))).toBe(true);
    expect(labels.some((l) => l.startsWith("[memory] onMemoryWrite(failing)"))).toBe(true);
    expect(labels.some((l) => l.startsWith("[memory] onSessionEnd(failing)"))).toBe(true);
  });
});

describe("store read", () => {
  it("treats a missing file as empty without a warning", async () => {
    const dir = await tmp();
    const store = new MarkdownStore(path.join(dir, "MEMORY.md"), 1000);
    expect(await store.entries()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });
  it("warns when the file cannot be read for another reason", async () => {
    const dir = await tmp();
    const store = new MarkdownStore(dir, 1000);
    expect(await store.entries()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("[memory] store read: Error EISDIR");
  });
});

describe("journal", () => {
  it("purge returns false for a missing or non-directory path and rethrows the rest", async () => {
    const dir = await tmp();
    expect(await memoryJournal.purge(path.join(dir, "absent"))).toBe(false);
    const file = path.join(dir, "file");
    await writeFile(file, "x");
    expect(await memoryJournal.purge(file)).toBe(false);
    expect(await memoryJournal.purge(path.join(file, "below"))).toBe(false);
  });
});

describe("session search on a failing database", () => {
  const broken = {
    dialecte: "sqlite",
    all: () => Promise.reject(new Error("db down")),
    get: () => Promise.reject(new Error("db down")),
  } as unknown as Executeur;

  it("logs the snippet search failure", async () => {
    expect(await sessionSearchSnippets(broken, 1, "hello world")).toEqual([]);
    const lines = warn.mock.calls.map((c) => String(c[0]));
    expect(lines).toContainEqual(expect.stringContaining("[memory] snippet search: Error: db down"));
  });
  it("logs a failing message read", async () => {
    expect(await sessionMessageByRef(broken, 1, 1)).toBeNull();
    expect(warn.mock.calls.map((c) => String(c[0]))).toContainEqual(
      expect.stringContaining("[memory] session message read: Error: db down"),
    );
  });
});

describe("appends after a successful write", () => {
  it("a failing journal or audit append is logged at error level and does not reach the caller", async () => {
    const error = vi.fn();
    brancherJournal(() => ({ debug, info: vi.fn(), warn, error }));
    await expect(
      appendOrReport("[memory] journal append", () => Promise.reject(new Error("disk full"))),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("[memory] journal append failed after a successful write (Error)"),
    );
    brancherJournal(() => ({ debug, info: vi.fn(), warn, error: vi.fn() }));
  });
});

describe("legacy migration", () => {
  it("never throws, even when the target cannot be inspected", async () => {
    const cible = await migrateLegacyMemory("/tmp/elpis\0bad", "alice");
    expect(typeof cible).toBe("string");
    expect(cible.endsWith("memory")).toBe(true);
  });
});

describe("header template", () => {
  it("a template with a format spec gives the default header and one throttled warning naming the key, never the template", async () => {
    resetWarnThrottle();
    const template = "## {label} {pct:08.3f} private-words";
    const spy = vi
      .spyOn(CTX, "override")
      .mockImplementation((key: string, fallback = "") =>
        key === "memory.header_template" ? template : fallback,
      );
    try {
      const file = path.join(await tmp(), "MEMORY.md");
      await writeFile(file, "alpha", "utf8");
      const store = new MarkdownStore(file, 100, { label: "MEMORY.md" });
      expect(await store.renderBlock()).toBe("## MEMORY.md  (5/100 chars \u00b7 5.0%)\n[be76] alpha");
      expect(await store.renderBlock()).toBe("## MEMORY.md  (5/100 chars \u00b7 5.0%)\n[be76] alpha");
      const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("header_template"));
      expect(lines).toEqual([
        "[memory] memory.header_template: Error: only {label}, {chars}, {limit} and {pct} are read: the default header is used",
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it("reads {label}, {chars}, {limit}, {pct} and doubled braces", async () => {
    const spy = vi
      .spyOn(CTX, "override")
      .mockImplementation((key: string, fallback = "") =>
        key === "memory.header_template" ? "{{{label}}} {chars}/{limit} {pct}%" : fallback,
      );
    try {
      const file = path.join(await tmp(), "MEMORY.md");
      await writeFile(file, "alpha", "utf8");
      expect(await new MarkdownStore(file, 100, { label: "MEMORY.md" }).renderBlock()).toBe(
        "{MEMORY.md} 5/100 5.0%\n[be76] alpha",
      );
    } finally {
      spy.mockRestore();
    }
  });
});
