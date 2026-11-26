// SPDX-License-Identifier: MIT
/** apps/core/test/prompts/echecs-visibles.test.ts — an unreadable prompt fragment still yields an empty text but is logged; an absent one stays quiet. */
import "../moteur-environnement";

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadAgentPersona, reglerSystemePourTests } from "../../src/prompts/systeme";

const warn = vi.fn();
let dossier = "";
let restaurer: () => void = () => undefined;

beforeEach(() => {
  warn.mockClear();
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
  dossier = mkdtempSync(join(tmpdir(), "elpis-prompts-"));
  restaurer = reglerSystemePourTests({ dossierPrompts: () => dossier });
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
