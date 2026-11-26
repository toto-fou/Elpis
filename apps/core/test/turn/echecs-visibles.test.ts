// SPDX-License-Identifier: MIT
/** apps/core/test/turn/echecs-visibles.test.ts — failures of the turn feature that used to be swallowed are now logged, aborts stay quiet. */
import "../moteur-environnement";

import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerChatTask, surFinDeTour, unregisterChatTask, viderEtatPourTests } from "../../src/turn/etat";
import { currentRun, reglerJournalPourTests, RunJournal, sweep } from "../../src/turn/journal-run";

const warn = vi.fn();
let dossier = "";

beforeEach(() => {
  warn.mockClear();
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
  dossier = mkdtempSync(join(tmpdir(), "elpis-echecs-"));
  reglerJournalPourTests({ dossier: join(dossier, "runs"), balayage: false });
});

afterEach(() => {
  brancherJournal(null);
  reglerJournalPourTests(null);
  viderEtatPourTests();
  rmSync(dossier, { recursive: true, force: true });
});

const warned = (label: string): boolean =>
  warn.mock.calls.some((c) => typeof c[0] === "string" && c[0].startsWith(label));

describe("end-of-turn subscribers", () => {
  it("a failing subscriber is logged and the next one still runs", () => {
    const next = vi.fn();
    const off1 = surFinDeTour(() => {
      throw new Error("subscriber down");
    });
    const off2 = surFinDeTour(next);
    const ctl = new AbortController();
    registerChatTask(7, ctl, "chat-a");
    unregisterChatTask(7, "chat-a", ctl);
    off1();
    off2();
    expect(next).toHaveBeenCalledTimes(1);
    expect(warned("[turn] end-of-turn subscriber")).toBe(true);
  });
});

describe("run journal", () => {
  it("an unreadable current.json is logged, a missing one stays quiet", async () => {
    const j = new RunJournal(3, "c-corrupt", "r1");
    expect(await j.open({ type: "run_started" })).toBe(true);
    expect(currentRun(3, "c-absent")).toBeNull();
    expect(warned("[run-journal] current.json unreadable")).toBe(false);
    writeFileSync(join(j.dir, "current.json"), "{not json");
    expect(currentRun(3, "c-corrupt")).toBeNull();
    expect(warned("[run-journal] current.json unreadable")).toBe(true);
  });

  it("a failing batch write is logged and the turn goes on", async () => {
    const j = new RunJournal(4, "c-write", "r2");
    expect(await j.open({ type: "run_started" })).toBe(true);
    await j.flush();
    rmSync(j.path);
    mkdirSync(j.path);
    j.append({ type: "content_token", text: "x" });
    await j.flush();
    expect(warned("[run-journal] batch write")).toBe(true);
  });

  it("a sweep over an unlistable root is logged, a missing root is not", () => {
    expect(sweep()).toBe(0);
    expect(warned("[run-journal] sweep listing")).toBe(false);
    const racine = join(dossier, "runs");
    mkdirSync(dossier, { recursive: true });
    writeFileSync(racine, "not a directory", { mode: 0o600 });
    expect(statSync(racine).isFile()).toBe(true);
    expect(sweep()).toBe(0);
    expect(warned("[run-journal] sweep listing")).toBe(true);
  });
});
