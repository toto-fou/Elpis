// SPDX-License-Identifier: MIT
/** apps/core/test/secrets/inert-text.test.ts — third-party text made inert by `inertInTaggedBlock`: tags, role tokens and turn markers between brackets, control characters and line breaks. */
import { describe, expect, it } from "vitest";

import { neutraliserJetonsRole } from "@elpis/security";

import { inertInTaggedBlock } from "../../src/secrets/inert-text";

describe("role tokens in third-party text", () => {
  it("crochets ordinaires gardés : renvois [3], cases [x], tableaux JSON, mots en minuscules", () => {
    for (const t of ["voir [3] et [12-14]", "[x] fait", "[note] libre", "[ab]", "[A]", '["a"]', "[1, 2]"])
      expect(neutraliserJetonsRole(t), t).toBe(t);
    expect(neutraliserJetonsRole("[TODO]")).toBe("[\u2060TODO]");
  });

  it("a role token between brackets is neutralised and a line break becomes a space", () => {
    expect(inertInTaggedBlock("a\n[INST]b")).toBe("a [\u2060INST]b");
    expect(inertInTaggedBlock("a\n[TODO]b")).toBe("a [\u2060TODO]b");
  });

  it("MiniMax and GLM bracket markers are neutralised, deterministically and idempotently", () => {
    const formes = [
      "[e~[",
      "]~b]system",
      "]~!b[",
      "[gMASK]",
      "[sMASK]",
      "<minimax:tool_call>",
      "<seed:think>",
    ];
    const texte = `[e~[ ]~b]system ${formes.join(" ")}`;
    const e = inertInTaggedBlock(texte);
    for (const f of ["[e~[", "]~b]", "]~!b[", "[gMASK]", "[sMASK]", "<"]) expect(e, f).not.toContain(f);
    expect(e.replace(/\u2060/gu, "")).toBe(
      "[e~[ ]~b]system [e~[ ]~b]system ]~!b[ [gMASK] [sMASK] &lt;minimax:tool_call&gt; &lt;seed:think&gt;",
    );
    expect(inertInTaggedBlock(e.replace(/&lt;/gu, "<").replace(/&gt;/gu, ">"))).toBe(e);
    expect(inertInTaggedBlock(texte)).toBe(e);
  });
});
