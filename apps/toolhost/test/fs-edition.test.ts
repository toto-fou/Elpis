// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-edition.test.ts — moteur d'édition et aides pures : enregistrement de la sortie. */
import { readFileSync } from "node:fs";

import type { Dict } from "@elpis/common";
import { parseToolArguments } from "@elpis/mcp-tools";
import { afterAll, describe, expect, it } from "vitest";

import { SessionCalcul } from "../src/files/calcul-execution";
import { ErreurCodec } from "../src/mcp/fs/codecs";
import {
  appliquerEdition,
  blocsSouples,
  candidatProche,
  errEdition,
  errFs,
  estValueError,
  ordonnerMulti,
  verifierRegexSure,
} from "../src/mcp/fs/edition";
import { editFileArgumentsSchema } from "../src/mcp/fs/fs-arguments-schema";
import type { Edit } from "../src/mcp/fs/fs-arguments-schema";
import {
  cleParcours,
  conventions,
  crlfDominant,
  encodageBom,
  estTexte,
  faireDiff,
  finsDeLigne,
  formaterLignes,
  nombreLignes,
  statsDiff,
  tronquer,
} from "../src/mcp/fs/texte";

/** `refus`: the argument boundary refuses the edit before the engine sees it (`invalid_argument` envelope). */
type Sortie =
  | { ok: [string, Dict] }
  | { valueerror: string; err: Dict }
  | { erreur: string; message: string }
  | { refus: Dict };

const V = JSON.parse(readFileSync(new URL("./vecteurs/fs-edition.json", import.meta.url), "utf-8")) as {
  editions: { texte: string; edit: Dict; sortie: Sortie }[];
  lots: { lot: unknown[]; sortie: { ordre: number[] } | { valueerror: string } | { refus: Dict } }[];
  souples: { texte: string; cible: string; blocs: [number, number, string, string][] }[];
  proches: { texte: string; ancien: string; sortie: string }[];
  diffs: { a: string; b: string; diff: string; stats: [number, number]; lignes: [number, number] }[];
  conventions: { texte: string; fins: string; crlf: boolean }[];
  octets: { hex: string; texte: boolean; enc: string; conv: Dict; conv_latin: Dict }[];
  tronque: { s: string; n: number; sortie: [string, boolean] }[];
  lignes: { lignes: string[]; debut: number; num: boolean; sortie: string }[];
  erreurs: { msg: string; err: Dict }[];
  parcours: { rel: string; dossier: boolean; cle: [number, string][] }[];
  regex_sure: { motif: string; erreur: string | null }[];
};

const fil = new SessionCalcul();
afterAll(() => fil.fermer());

/** The items of a batch as edit_file reads them, or the argument boundary's refusal. */
function readEdits(edits: readonly unknown[]): { edits: Edit[] } | { refus: Dict } {
  const r = parseToolArguments("edit_file", editFileArgumentsSchema, { path: "x", action: "multi", edits });
  return r.ok ? { edits: r.value.edits } : { refus: r.refusal };
}

async function sortieTs(texte: string, edit: Edit): Promise<Sortie> {
  try {
    return { ok: await appliquerEdition(texte, edit, fil) };
  } catch (e) {
    if (estValueError(e)) return { valueerror: e.message, err: errEdition(e) };
    if (e instanceof ErreurCodec) return { erreur: e.kind, message: e.message };
    if (e instanceof Error) return { erreur: e.name, message: e.message };
    throw e;
  }
}

describe("_apply_one_edit (enregistrement)", () => {
  it.each(V.editions.map((c, i) => [i, JSON.stringify(c.edit).slice(0, 80), c] as const))(
    "%i %s",
    async (_i, _n, c) => {
      const r = readEdits([c.edit]);
      expect("edits" in r ? await sortieTs(c.texte, r.edits[0]!) : r).toEqual(c.sortie);
    },
  );
});

describe("_order_multi_edits (enregistrement)", () => {
  it.each(V.lots.map((c, i) => [i, c] as const))("lot %i", (_i, c) => {
    const r = readEdits(c.lot);
    if (!("edits" in r)) {
      expect(r).toEqual(c.sortie);
      return;
    }
    let sortie: unknown;
    try {
      sortie = { ordre: ordonnerMulti(r.edits).map(([i]) => i) };
    } catch (e) {
      sortie = { valueerror: (e as Error).message };
    }
    expect(sortie).toEqual(c.sortie);
  });
});

describe("aides pures (vecteurs)", () => {
  it("_flexible_block_matches", () => {
    for (const c of V.souples)
      expect(blocsSouples(c.texte, c.cible), JSON.stringify([c.texte, c.cible])).toEqual(c.blocs);
  });

  it("_nearest_candidate", () => {
    for (const c of V.proches) expect(candidatProche(c.texte, c.ancien)).toBe(c.sortie);
  });

  it("_make_diff, _line_diff_stats, _line_count", () => {
    for (const c of V.diffs) {
      expect(faireDiff(c.a, c.b, "src/x.py")).toBe(c.diff);
      expect(statsDiff(c.a, c.b)).toEqual(c.stats);
      expect([nombreLignes(c.a), nombreLignes(c.b)]).toEqual(c.lignes);
    }
  });

  it("_line_endings, _crlf_dominant", () => {
    for (const c of V.conventions)
      expect([finsDeLigne(c.texte), crlfDominant(c.texte)]).toEqual([c.fins, c.crlf]);
  });

  it("_is_text_bytes, _encodage, _text_conventions", () => {
    for (const c of V.octets) {
      const b = Buffer.from(c.hex, "hex");
      expect([estTexte(b), encodageBom(b)], c.hex).toEqual([c.texte, c.enc]);
      expect(conventions(b, new TextDecoder().decode(b), "utf-8"), c.hex).toEqual(c.conv);
      expect(conventions(b, b.toString("latin1"), "latin-1", true), c.hex).toEqual(c.conv_latin);
    }
  });

  it("_trunc, _format_lines", () => {
    // `_trunc` counts UTF-16 units.
    for (const c of V.tronque) expect(tronquer(c.s, c.n)).toEqual(c.sortie);
    expect(tronquer("é😀xyz", 2)).toEqual(["é\n...[truncated: 5 chars omitted of 6]", true]);
    for (const c of V.lignes) expect(formaterLignes(c.lignes, c.debut, c.num)).toBe(c.sortie);
  });

  it("_err (code machine), _cle_parcours, _check_regex_safe", () => {
    for (const c of V.erreurs) expect(errFs(c.msg, c.msg ? "h" : "")).toEqual(c.err);
    for (const c of V.parcours) expect(cleParcours(c.rel, c.dossier)).toEqual(c.cle);
    for (const c of V.regex_sure) {
      let m: string | null = null;
      try {
        verifierRegexSure(c.motif);
      } catch (e) {
        m = (e as Error).message;
      }
      expect(m).toBe(c.erreur);
    }
  });
});

describe("edits count the lines of a file ended by \\r\\n, \\r or \\n", () => {
  const one = (edit: Dict): Edit => {
    const r = readEdits([edit]);
    if (!("edits" in r)) throw new Error("edit refused");
    return r.edits[0]!;
  };

  it("an anchor inserts after the line it is on", async () => {
    const edit = one({ action: "anchor", anchor_str: "one", position: "after", content: "new" });
    expect(await appliquerEdition("one\rtwo\nthree", edit, fil)).toEqual([
      "one\rnew\ntwo\nthree",
      { action: "anchor", position: "after", anchor_line: 1, occurrence: 1 },
    ]);
  });

  it("a whitespace-tolerant str_replace finds its block in a file whose lines end with \\r alone", async () => {
    const text = "def f():\r    return 1\r\rx = 2\r";
    expect(blocsSouples(text, "def f():  \n    return 1\n")).toEqual([[0, 22, "", ""]]);
    const edit = one({
      action: "str_replace",
      old_str: "def f():  \n    return 1\n",
      new_str: "def g():\n    return 2\n",
    });
    expect(await appliquerEdition(text, edit, fil)).toEqual([
      "def g():\n    return 2\n\rx = 2\r",
      {
        action: "str_replace",
        replacements: 1,
        matched: "trailing_ws",
        note: "Non-literal match: old_str differed by trailing whitespace. Check the diff.",
      },
    ]);
  });

  it("a whitespace-tolerant block that does not end with a line end stops before the line end of its last line", async () => {
    const edit = one({ action: "str_replace", old_str: "a  \nb", new_str: "X\nY" });
    expect((await appliquerEdition("a\r\nb\r\nc\r\n", edit, fil))[0]).toBe("X\nY\r\nc\r\n");
    expect(blocsSouples("a\r\nb\r\nc\r\n", "a  \nb\n")).toEqual([[0, 6, "", ""]]);
  });

  it("the occurrences of an ambiguous old_str carry their line numbers", async () => {
    const edit = one({ action: "str_replace", old_str: "x", new_str: "y", count: 1 });
    const refusal = await appliquerEdition("x\rx\r\nx", edit, fil).then(
      () => null,
      (e: unknown) => (e instanceof Error ? errEdition(e) : null),
    );
    expect(refusal).toMatchObject({
      error: "old_str_ambiguous",
      occurrences: [
        { line: 1, text: "x" },
        { line: 2, text: "x" },
        { line: 3, text: "x" },
      ],
      total: 3,
    });
  });
});
