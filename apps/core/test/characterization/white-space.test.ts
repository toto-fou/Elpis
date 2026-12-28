// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/white-space.test.ts — which characters the core reads as white space, site by site: tool calls written as text, the live markup gate, memory and todo comparison forms, one-line skill fields, secret masking of a run export, skin CSS checks; one row per character. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { SkinError, validateCss } from "../../src/appearance/skins";
import { masquer } from "../../src/executions/chronologie";
import {
  cleanJsonText,
  extractToolCalls,
  looksLikePureToolCallText,
  openCallAtEnd,
} from "../../src/loop/analyse-appels";
import { LIVE_MARKUP_SUSPECT_RE } from "../../src/loop/texte-direct";
import { normalizeForMatch } from "../../src/memory/magasin";
import { uneLigne } from "../../src/skills/bibliotheque";
import { normText } from "../../src/tools/todo/normalisation";

/** The separators FS and US (U+001C, U+001F), three white space characters (space, U+0085, U+3000) and U+FEFF, which is no white space. */
const CHARS = ["\x1c", "\x1f", " ", "\x85", "\u3000", "\ufeff"] as const;

/** What `f` gives for each character of `CHARS`, in order. */
const rows = (f: (c: string) => unknown): unknown[] => CHARS.map((c) => f(c));

const CALL = '{"name":"lire","arguments":{}}';

describe("tool calls written as text", () => {
  it("two JSON calls separated by the character: the number of calls read", () => {
    expect(rows((c) => extractToolCalls(`${CALL}${c}${CALL}`)?.length ?? null)).toEqual([
      null,
      null,
      2,
      2,
      2,
      null,
    ]);
  });

  it("a <tool_call> block after the character is a reply made only of a call", () => {
    expect(rows((c) => looksLikePureToolCallText(`${c}<tool_call>${CALL}</tool_call>`))).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
    ]);
  });

  it("a <function=…> tag followed by the character is a call left open", () => {
    expect(rows((c) => openCallAtEnd(`<function=lire>${c}`))).toEqual([
      null,
      null,
      "lire",
      "lire",
      "lire",
      null,
    ]);
  });

  it("a ```json fence around JSON, the character inside the fence", () => {
    expect(rows((c) => cleanJsonText(`\`\`\`json${c}{"a":1}${c}\`\`\``))).toEqual([
      '\x1c{"a":1}\x1c',
      '\x1f{"a":1}\x1f',
      '{"a":1}',
      '{"a":1}',
      '{"a":1}',
      '\ufeff{"a":1}\ufeff',
    ]);
  });

  it("the live gate holds back `<` then the character then a tag name", () => {
    expect(rows((c) => LIVE_MARKUP_SUSPECT_RE.exec(`x <${c}tool_call>`)?.index ?? null)).toEqual([
      null,
      null,
      2,
      2,
      2,
      null,
    ]);
  });
});

describe("comparison forms (never stored)", () => {
  it("memory target: runs of white space folded to one space", () => {
    expect(rows((c) => normalizeForMatch(`Alpha${c}Beta`))).toEqual([
      "alpha\x1cbeta",
      "alpha\x1fbeta",
      "alpha beta",
      "alpha beta",
      "alpha beta",
      "alpha\ufeffbeta",
    ]);
  });

  it("todo label: runs of white space folded to one space", () => {
    expect(rows((c) => normText(`Fix${c}bug`))).toEqual([
      "fix\x1cbug",
      "fix\x1fbug",
      "fix bug",
      "fix bug",
      "fix bug",
      "fix\ufeffbug",
    ]);
  });
});

describe("skill fields written on one line", () => {
  it("two characters in a row become one space", () => {
    expect(rows((c) => uneLigne(`a${c}${c}b`))).toEqual([
      "a b",
      "a b",
      "a b",
      "a b",
      "a b",
      "a\ufeff\ufeffb",
    ]);
  });
});

describe("secret masking of a run export", () => {
  it("a key and its value split by the character", () => {
    expect(rows((c) => masquer(`password${c}=hunter2`))).toEqual([
      "password\x1c=***",
      "password\x1f=***",
      "password =***",
      "password\x85=***",
      "password\u3000=***",
      "password\ufeff=hunter2",
    ]);
  });

  it("a value holding the character", () => {
    expect(rows((c) => masquer(`token=abc${c}def`))).toEqual([
      "token=***",
      "token=***",
      "token=*** def",
      "token=***\x85def",
      "token=***\u3000def",
      "token=***",
    ]);
  });

  it("URL credentials holding the character", () => {
    expect(rows((c) => masquer(`https://us${c}er:pw@host/x`))).toEqual([
      "https://***@host/x",
      "https://***@host/x",
      "https://us er:pw@host/x",
      "https://us\x85er:pw@host/x",
      "https://us\u3000er:pw@host/x",
      "https://***@host/x",
    ]);
  });

  it("an authorization header with the character around its scheme", () => {
    expect(rows((c) => masquer(`Authorization:${c}Bearer${c}abc`))).toEqual(
      CHARS.map(() => "Authorization: ***"),
    );
  });
});

describe("skin CSS checks", () => {
  /** "ok" when the sheet is accepted, else the refusal. */
  const check = (css: string): string => {
    try {
      validateCss(css, new Set(["a.png"]));
      return "ok";
    } catch (e) {
      if (!(e instanceof SkinError)) throw e;
      return e.message;
    }
  };
  const BEHAVIOR = "skin.css: behavior not allowed.";
  const URL_REFUSED = (arg: string): string =>
    `skin.css: url() refused (${JSON.stringify(arg)}): only assets/<image> and data:image/(png|jpeg|webp|gif) are allowed.`;

  it("`behavior` then the character before its colon", () => {
    expect(rows((c) => check(`.a{behavior${c}:x}`))).toEqual([
      BEHAVIOR,
      BEHAVIOR,
      BEHAVIOR,
      BEHAVIOR,
      BEHAVIOR,
      "ok",
    ]);
  });

  it("the character inside url( ) around a quoted asset", () => {
    expect(rows((c) => check(`.a{background:url(${c}'assets/a.png'${c})}`))).toEqual([
      URL_REFUSED("\x1c'assets/a.png'\x1c"),
      URL_REFUSED("\x1f'assets/a.png'\x1f"),
      "ok",
      "ok",
      "ok",
      URL_REFUSED("'assets/a.png'"),
    ]);
  });

  it("the character after a hexadecimal escape", () => {
    expect(rows((c) => check(`.a::before{content:"\\2d${c}x"}`))).toEqual(CHARS.map(() => "ok"));
  });
});
