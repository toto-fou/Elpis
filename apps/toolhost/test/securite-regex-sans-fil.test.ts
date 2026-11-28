// SPDX-License-Identifier: MIT
/** apps/toolhost/test/securite-regex-sans-fil.test.ts — fichier du calculation thread missing : un motif des outils est refusé, jamais exécuté sur la boucle ; l'éditeur garde son repli sur place. */
import type * as Fs from "node:fs";

import { describe, expect, it, vi } from "vitest";

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof Fs>();
  return {
    ...fs,
    existsSync: (p: Parameters<typeof fs.existsSync>[0]) =>
      !String(p).includes("calcul-fil") && fs.existsSync(p),
  };
});

const { ToolRefusal } = await import("../src/tool-refusal");
const { avecFilCalcul, REGEX_SANS_FIL } = await import("../src/files/calcul-execution");
const { compilePattern } = await import("../src/mcp/fs/pattern");

describe("calculation thread missing", () => {
  it("a pattern is refused with a refusal the model reads, with no search run in place", async () => {
    const m = compilePattern("(a|a)*$");
    const espions = [vi.spyOn(RegExp.prototype, "exec"), vi.spyOn(RegExp.prototype, "test")];
    const e = await avecFilCalcul((fil) => fil.present(m, "aaa!")).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ToolRefusal);
    expect((e as Error).message).toBe(REGEX_SANS_FIL);
    for (const espion of espions) {
      expect(espion).not.toHaveBeenCalled();
      espion.mockRestore();
    }
  });

  it("the text of a .docx keeps its in-place fallback (a content failure, not a thread failure)", async () => {
    await expect(avecFilCalcul((fil) => fil.docx(new Uint8Array([1, 2, 3])))).rejects.not.toThrow(
      REGEX_SANS_FIL,
    );
  });
});
