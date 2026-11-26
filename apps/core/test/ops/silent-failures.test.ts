// SPDX-License-Identifier: MIT
/** apps/core/test/ops/silent-failures.test.ts — operation failures that used to vanish are now traced or surfaced. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CycleDeVie } from "../../src/cycle";
import type { Journal } from "../../src/journal";
import {
  activeGenerations,
  annulerRechargement,
  lireGenerationsMain,
  planifierRechargement,
} from "../../src/ops/redemarrage";
import { verrousChat } from "../../src/turn/etat";
import { journalMuet } from "../aides";

const logs: { level: string; text: string }[] = [];
let racine = "";

beforeEach(() => {
  logs.length = 0;
  racine = mkdtempSync(join(tmpdir(), "silent-ops-"));
  brancherJournal(() => ({
    debug: (...a) => logs.push({ level: "debug", text: a.join(" ") }),
    info: (...a) => logs.push({ level: "info", text: a.join(" ") }),
    warn: (...a) => logs.push({ level: "warn", text: a.join(" ") }),
    error: (...a) => logs.push({ level: "error", text: a.join(" ") }),
  }));
});
afterEach(() => {
  brancherJournal(null);
  annulerRechargement();
  vi.restoreAllMocks();
  rmSync(racine, { recursive: true, force: true });
});

describe("reload drain", () => {
  it("a rejecting local count waits for the ceiling, then still reloads", async () => {
    const cycle = new CycleDeVie(journalMuet);
    let lancements = 0;
    cycle.brancherRedemarrage(() => lancements++);
    planifierRechargement(cycle, journalMuet, 5, activeGenerations, {
      locales: () => Promise.reject(new Error("count down")),
      drainMs: 40,
      pauseMs: 10,
    });
    await vi.waitFor(() => expect(lancements).toBe(1), { timeout: 5_000 });
  });
});

describe("generations count", () => {
  it("a failing count rejects instead of reading as zero generations", async () => {
    vi.spyOn(verrousChat, "countHeld").mockImplementation(() => {
      throw new Error("lock table broken");
    });
    await expect(activeGenerations()).rejects.toThrow("lock table broken");
  });

  it("an unreachable main yields null (unknown) and a warning", async () => {
    const hs = (() => Promise.reject(new Error("connect ECONNREFUSED"))) as unknown as typeof fetch;
    expect(await lireGenerationsMain({ url: "http://127.0.0.1:9", jeton: () => "j", fetch: hs })).toBeNull();
    expect(
      logs.some((l) => l.level === "warn" && l.text.includes("[reload] main generations unreadable")),
    ).toBe(true);
  });

  it("a rejecting generations source is logged by the reload planner, not left unhandled", async () => {
    const warn = vi.fn();
    const journal = { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() } as unknown as Journal;
    planifierRechargement(new CycleDeVie(journalMuet), journal, 60_000, () =>
      Promise.reject(new Error("source down")),
    );
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(String(warn.mock.calls[0]?.[1] ?? warn.mock.calls[0]?.[0])).toContain("illisibles");
  });
});
