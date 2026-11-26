// SPDX-License-Identifier: MIT
/** apps/core/test/context/echecs-visibles.test.ts — context failures that used to be swallowed are logged with their fallback unchanged; an absent file stays quiet. */
import "../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { networkStatusLine } from "../../src/context/assemblage";
import { resolveText } from "../../src/context/config-contexte";
import { chargerJson } from "../../src/context/elagage";
import { installerProfilReseau } from "../../src/context/ports";
import { bufferTokens } from "../../src/context/porte-compaction";
import { imageTokenCost } from "../../src/context/tokens";

const warn = vi.fn();
let dossier = "";

beforeEach(() => {
  warn.mockClear();
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
  dossier = mkdtempSync(join(tmpdir(), "elpis-ctx-"));
});

afterEach(() => {
  brancherJournal(null);
  installerProfilReseau(null);
  rmSync(dossier, { recursive: true, force: true });
});

const warned = (label: string): boolean =>
  warn.mock.calls.some((c) => typeof c[0] === "string" && c[0].startsWith(label));

describe("prompt assembly fallbacks", () => {
  it("an unresolvable network profile keeps the neutral sentence and is logged", async () => {
    installerProfilReseau({ profilReseau: () => Promise.reject(new Error("profile store down")) });
    const ligne = await networkStatusLine("alice");
    expect(ligne).toContain("Network: depends on the sandbox profile");
    expect(warned("[context] network status line")).toBe(true);
  });

  it("an unreadable image cost setting falls back to 1500 and is logged", () => {
    const restaurer = surchargerConfig({ CTX_IMAGE_TOKEN_COST: "not a number" } as never);
    try {
      expect(imageTokenCost()).toBe(1500);
    } finally {
      restaurer();
    }
    expect(warned("[context] image token cost")).toBe(true);
  });
});

describe("legitimate values are not replaced by a fallback", () => {
  it("a zero buffer setting stays zero (automatic margin) and an explicit one is kept, without a trace", () => {
    const restaurer = surchargerConfig({ COMPACTION_BUFFER_TOKENS: 0 } as never);
    try {
      expect(bufferTokens(100_000)).toBe(10_000);
    } finally {
      restaurer();
    }
    const restaurer2 = surchargerConfig({ COMPACTION_BUFFER_TOKENS: 5000 } as never);
    try {
      expect(bufferTokens(100_000)).toBe(5000);
    } finally {
      restaurer2();
    }
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("system prompt files", () => {
  it("a missing file is quiet, an unreadable one is logged; both give an empty text", () => {
    expect(resolveText({ file: join(dossier, "absent.md") })).toBe("");
    expect(warned("[context] system prompt file read")).toBe(false);
    expect(resolveText({ file: dossier })).toBe("");
    expect(warned("[context] system prompt file read")).toBe(true);
  });
});

describe("expected non-JSON text", () => {
  it("is reported as not read, without a trace", () => {
    expect(chargerJson("not json")).toEqual({ ok: false });
    expect(warn).not.toHaveBeenCalled();
  });
});
