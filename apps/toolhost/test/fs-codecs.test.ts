// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-codecs.test.ts — codecs Python de read_file et write_file rejoués contre Python (vecteurs). */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { decoderPy, encoderPy, ErreurCodec } from "../src/mcp/fs/codecs";

type Resultat = { texte: string } | { hex: string } | { erreur: string; start?: number; message?: string };

const V = JSON.parse(readFileSync(new URL("./vecteurs/fs-codecs.json", import.meta.url), "utf-8")) as {
  noms: Record<string, { nom: unknown; dec: Resultat; enc: Resultat }>;
  tables: Record<string, (string | null)[]>;
  decodages: { octets: string; enc: string; strict: Resultat; remplace: Resultat }[];
  encodages: { texte: string; enc: string; sortie: Resultat }[];
};

/** Codecs multi-octets : décodés par le TextDecoder (WHATWG), encodage refusé (écart consigné). */
const MULTI = new Set(["shift_jis", "sjis", "euc-jp", "gbk", "big5", "euc-kr", "gb18030"]);
/** Codecs Python que le port ne connaît pas (écart consigné : « unknown encoding »). */
const ABSENTS = new Set(["utf_7"]);

/** Test-only: the Python class name the recorded vectors give each codec failure. */
const RECORDED_NAME = {
  decode: "UnicodeDecodeError",
  encode: "UnicodeEncodeError",
  lookup: "LookupError",
} as const;

function dec(b: Buffer, enc: string, errors: "strict" | "replace"): Resultat {
  try {
    return { texte: decoderPy(b, enc, errors) };
  } catch (e) {
    if (!(e instanceof ErreurCodec)) throw e;
    return e.kind === "lookup"
      ? { erreur: RECORDED_NAME[e.kind], message: e.message }
      : { erreur: RECORDED_NAME[e.kind], start: e.start ?? -1 };
  }
}

function enc(t: string, e: string): Resultat {
  try {
    return { hex: encoderPy(t, e).toString("hex") };
  } catch (x) {
    if (!(x instanceof ErreurCodec)) throw x;
    return x.kind === "lookup"
      ? { erreur: RECORDED_NAME[x.kind], message: x.message }
      : { erreur: RECORDED_NAME[x.kind], start: x.start ?? -1, message: x.message };
  }
}

describe("codecs (vecteurs Python)", () => {
  it("noms et alias", () => {
    for (const [nom, c] of Object.entries(V.noms)) {
      if (ABSENTS.has(nom)) continue;
      expect(dec(Buffer.from("café"), nom, "replace"), nom).toEqual(c.dec);
      if (!MULTI.has(nom)) expect(enc("café", nom), nom).toEqual(c.enc);
    }
  });

  it("tables des codecs à un octet", () => {
    for (const [nom, table] of Object.entries(V.tables))
      for (let i = 0; i < 256; i++) {
        const r = dec(Buffer.from([i]), nom, "strict");
        expect("texte" in r ? r.texte : null, `${nom} ${i}`).toBe(table[i]);
      }
  });

  it("décodage strict (position) et avec remplacement", () => {
    for (const c of V.decodages) {
      const b = Buffer.from(c.octets, "hex");
      expect(dec(b, c.enc, "strict"), `${c.enc} ${c.octets}`).toEqual(c.strict);
      expect(dec(b, c.enc, "replace"), `${c.enc} ${c.octets}`).toEqual(c.remplace);
    }
  });

  it("encodage strict (position en points de code)", () => {
    for (const c of V.encodages)
      expect(enc(c.texte, c.enc), `${c.enc} ${JSON.stringify(c.texte)}`).toEqual(c.sortie);
  });
});

/** Decoded text, or the offset of a strict failure. */
type Outcome = readonly [strict: string | number, replace: string];

/** [bytes in hex, utf-16 (BOM read), utf-16-le, utf-16-be]. */
type Row = readonly [string, Outcome, Outcome, Outcome];

// prettier-ignore
const ROWS: readonly Row[] = [
  ["", ["", ""], ["", ""], ["", ""]],
  ["4100", ["A", "A"], ["A", "A"], ["\u4100", "\u4100"]],
  ["0041", ["\u4100", "\u4100"], ["\u4100", "\u4100"], ["A", "A"]],
  ["41004200", ["AB", "AB"], ["AB", "AB"], ["\u4100\u4200", "\u4100\u4200"]],
  ["00410042", ["\u4100\u4200", "\u4100\u4200"], ["\u4100\u4200", "\u4100\u4200"], ["AB", "AB"]],
  ["fffe4100", ["A", "A"], ["\ufeffA", "\ufeffA"], ["\ufffe\u4100", "\ufffe\u4100"]],
  ["feff0041", ["A", "A"], ["\ufffe\u4100", "\ufffe\u4100"], ["\ufeffA", "\ufeffA"]],
  ["fffe", ["", ""], ["\ufeff", "\ufeff"], ["\ufffe", "\ufffe"]],
  ["feff", ["", ""], ["\ufffe", "\ufffe"], ["\ufeff", "\ufeff"]],
  ["fffe41", [2, "\ufffd"], [2, "\ufeff\ufffd"], [2, "\ufffe\ufffd"]],
  ["feff00", [2, "\ufffd"], [2, "\ufffe\ufffd"], [2, "\ufeff\ufffd"]],
  ["3dd800de", ["\ud83d\ude00", "\ud83d\ude00"], ["\ud83d\ude00", "\ud83d\ude00"], ["\u3dd8\u00de", "\u3dd8\u00de"]],
  ["d83dde00", ["\u3dd8\u00de", "\u3dd8\u00de"], ["\u3dd8\u00de", "\u3dd8\u00de"], ["\ud83d\ude00", "\ud83d\ude00"]],
  ["3dd8", [0, "\ufffd"], [0, "\ufffd"], ["\u3dd8", "\u3dd8"]],
  ["d83d", ["\u3dd8", "\u3dd8"], ["\u3dd8", "\u3dd8"], [0, "\ufffd"]],
  ["00dc4100", [0, "\ufffdA"], [0, "\ufffdA"], ["\u00dc\u4100", "\u00dc\u4100"]],
  ["dc000041", ["\u00dc\u4100", "\u00dc\u4100"], ["\u00dc\u4100", "\u00dc\u4100"], [0, "\ufffdA"]],
  ["00d84100", [0, "\ufffdA"], [0, "\ufffdA"], ["\u00d8\u4100", "\u00d8\u4100"]],
  ["d8000041", ["\u00d8\u4100", "\u00d8\u4100"], ["\u00d8\u4100", "\u00d8\u4100"], [0, "\ufffdA"]],
  ["00d800d800dc", [0, "\ufffd\ud800\udc00"], [0, "\ufffd\ud800\udc00"], ["\u00d8\u00d8\u00dc", "\u00d8\u00d8\u00dc"]],
  ["d800d800dc00", ["\u00d8\u00d8\u00dc", "\u00d8\u00d8\u00dc"], ["\u00d8\u00d8\u00dc", "\u00d8\u00d8\u00dc"], [0, "\ufffd\ud800\udc00"]],
  ["00d841", [0, "\ufffd\ufffd"], [0, "\ufffd\ufffd"], [2, "\u00d8\ufffd"]],
  ["d80041", [2, "\u00d8\ufffd"], [2, "\u00d8\ufffd"], [0, "\ufffd\ufffd"]],
  ["4100d8", [2, "A\ufffd"], [2, "A\ufffd"], [2, "\u4100\ufffd"]],
  ["410000d841", [2, "A\ufffd\ufffd"], [2, "A\ufffd\ufffd"], [4, "\u4100\u00d8\ufffd"]],
  ["00410000d841", ["\u4100\u0000\u41d8", "\u4100\u0000\u41d8"], ["\u4100\u0000\u41d8", "\u4100\u0000\u41d8"], [4, "A\u0000\ufffd"]],
  ["41", [0, "\ufffd"], [0, "\ufffd"], [0, "\ufffd"]],
  ["4100e9", [2, "A\ufffd"], [2, "A\ufffd"], [2, "\u4100\ufffd"]],
  ["00de3dd8", [0, "\ufffd\ufffd"], [0, "\ufffd\ufffd"], ["\u00de\u3dd8", "\u00de\u3dd8"]],
  ["fffe00d841", [2, "\ufffd\ufffd"], [2, "\ufeff\ufffd\ufffd"], [4, "\ufffe\u00d8\ufffd"]],
  ["feffd80041", [2, "\ufffd\ufffd"], [4, "\ufffe\u00d8\ufffd"], [2, "\ufeff\ufffd\ufffd"]],
  ["fffe00dc", [2, "\ufffd"], [2, "\ufeff\ufffd"], ["\ufffe\u00dc", "\ufffe\u00dc"]],
  ["feff00dc", ["\u00dc", "\u00dc"], [2, "\ufffe\ufffd"], ["\ufeff\u00dc", "\ufeff\u00dc"]],
  ["e900", ["\u00e9", "\u00e9"], ["\u00e9", "\u00e9"], ["\ue900", "\ue900"]],
  ["00e9", ["\ue900", "\ue900"], ["\ue900", "\ue900"], ["\u00e9", "\u00e9"]],
  ["ffd8ffdb", [0, "\ufffd\ufffd"], [0, "\ufffd\ufffd"], ["\uffd8\uffdb", "\uffd8\uffdb"]],
];

/** Text of a strict decoding, or the offset of its failure. */
function strict(bytes: Buffer, encoding: string): string | number {
  try {
    return decoderPy(bytes, encoding, "strict");
  } catch (e) {
    if (!(e instanceof ErreurCodec) || e.kind !== "decode" || e.start === null) throw e;
    return e.start;
  }
}

describe("UTF-16 decoding: BOM read, unpaired surrogates, odd byte counts", () => {
  it.each(ROWS)("%s", (hex, bom, le, be) => {
    const bytes = Buffer.from(hex, "hex");
    const cases = [
      ["utf-16", bom],
      ["utf-16-le", le],
      ["utf-16-be", be],
    ] as const;
    for (const [encoding, [failure, text]] of cases) {
      expect(strict(bytes, encoding), encoding).toBe(failure);
      expect(decoderPy(bytes, encoding, "replace"), encoding).toBe(text);
    }
  });
});
