// SPDX-License-Identifier: MIT
/** apps/core/test/prompts/echecs-visibles.test.ts — an unreadable prompt fragment still yields an empty text but is logged; an absent one stays quiet. */
import "../moteur-environnement";

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CTX } from "../../src/context/config-contexte";
import {
  assembleSystemMessages,
  loadAgentPersona,
  setPromptSettingsForTests,
} from "../../src/prompts/system";

const warn = vi.fn();
let dossier = "";
let restaurer: () => void = () => undefined;

beforeEach(() => {
  warn.mockClear();
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
  dossier = mkdtempSync(join(tmpdir(), "elpis-prompts-"));
  restaurer = setPromptSettingsForTests({ shippedFolder: () => dossier });
});

afterEach(() => {
  restaurer();
  brancherJournal(null);
  rmSync(dossier, { recursive: true, force: true });
});

const warned = (label: string): boolean =>
  warn.mock.calls.some((c) => typeof c[0] === "string" && c[0].startsWith(label));

describe("prompt fragments", () => {
  it("an absent fragment is quiet", async () => {
    expect(await loadAgentPersona("absent")).toBe("");
    expect(warned("[prompts]")).toBe(false);
  });

  it("an unreadable fragment gives an empty text and is logged", async () => {
    mkdirSync(join(dossier, "broken.md"));
    expect(await loadAgentPersona("broken")).toBe("");
    expect(warned("[prompts] fragment read")).toBe(true);
  });
});

describe("context overrides", () => {
  it("a legitimately empty override stays empty and a failing one falls back to the default, logged", async () => {
    const entrees = { customSys: "SYS", today: "2026-01-01", modelLabel: "m" };
    const spy = vi.spyOn(CTX, "override").mockImplementation(() => "");
    try {
      const [msg] = await assembleSystemMessages(entrees);
      expect(msg?.content).toBe("SYSToday's date: 2026-01-01.\nBacking model: m.");
      expect(warn).not.toHaveBeenCalled();
      spy.mockImplementation(() => {
        throw new Error("override store down");
      });
      const [repli] = await assembleSystemMessages(entrees);
      expect(repli?.content).toBe("SYS\n\n---\n\nToday's date: 2026-01-01.\nBacking model: m.");
    } finally {
      spy.mockRestore();
    }
    expect(warned("[prompts] context override")).toBe(true);
  });
});
