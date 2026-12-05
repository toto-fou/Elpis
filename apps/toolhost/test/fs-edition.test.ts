// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-edition.test.ts — moteur d'édition et aides pures de fs_tools.py rejoués contre Python (vecteurs). */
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
import { ErreurPyRe } from "@elpis/common";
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

type Sortie =
  { ok: [string, Dict] } | { valueerror: string; err: Dict } | { erreur: string; message: string };

const V = JSON.parse(readFileSync(new URL("./vecteurs/fs-edition.json", import.meta.url), "utf-8")) as {
  editions: { texte: string; edit: Dict; sortie: Sortie }[];
  lots: { lot: unknown[]; sortie: { ordre: number[] } | { valueerror: string } }[];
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

/** Test-only: the Python class name the recorded vectors give each codec failure. */
const RECORDED_NAME = {
  decode: "UnicodeDecodeError",
  encode: "UnicodeEncodeError",
  lookup: "LookupError",
} as const;

const fil = new SessionCalcul();
afterAll(() => fil.fermer());

/** The items of a batch as edit_file reads them, or `null` when the argument boundary refuses one. */
function readEdits(edits: readonly unknown[]): Edit[] | null {
  const r = parseToolArguments("edit_file", editFileArgumentsSchema, { path: "x", action: "multi", edits });
  return r.ok ? r.value.edits : null;
}

/** Recorded rows whose edit the argument boundary refuses before the engine sees it (`invalid_argument`): an unknown action, a position other than before/after, a count that is no integer. */
const REFUSED_EDITS: readonly Dict[] = [
  { action: "frobnicate" },
  { action: "anchor", anchor_str: "def", position: "middle", content: "x" },
  { action: "str_replace", old_str: "same", new_str: "S", count: "deux" },
];

/** Recorded batches the argument boundary refuses: start_line "x", end_line "y", an item that is no object. */
const REFUSED_BATCHES = [5, 6, 8];

/** Separators Python's `splitlines` ended a line on and the editor convention (`\r\n`, `\r`, `\n`) does not. */
const PYTHON_ONLY_BREAKS = ["\v", "\f", "\x1c", "\x1d", "\x1e", "\x85", "\u2028", "\u2029"];
const LINE_NUMBERED = new Set(["insert", "delete", "replace", "indent"]);

/** Retired rows: an edit addressed by line numbers on a text holding one of `PYTHON_ONLY_BREAKS`, where Python counted more lines. */
const retired = (texte: string, edit: Dict): boolean =>
  LINE_NUMBERED.has(String(edit["action"])) && PYTHON_ONLY_BREAKS.some((b) => texte.includes(b));

async function sortieTs(texte: string, edit: Edit): Promise<Sortie> {
  try {
    return { ok: await appliquerEdition(texte, edit, fil) };
  } catch (e) {
    if (estValueError(e)) return { valueerror: e.message, err: errEdition(e) };
    if (e instanceof ErreurCodec) return { erreur: RECORDED_NAME[e.kind], message: e.message };
    if (e instanceof ErreurPyRe) return { erreur: e.name, message: e.message };
    if (e instanceof Error) return { erreur: e.name, message: e.message };
    throw e;
  }
}

/** Positions des blocs en unités UTF-16 → points de code (Python). */
function enPoints(texte: string, i: number): number {
  return Array.from(texte.slice(0, i)).length;
}

describe("_apply_one_edit (vecteurs)", () => {
  it("the rows refused at the argument boundary are exactly the retired ones", () => {
    const refused = V.editions.filter((c) => readEdits([c.edit]) === null).map((c) => c.edit);
    expect(refused).toHaveLength(27);
    for (const e of refused) expect(REFUSED_EDITS).toContainEqual(e);
  });

  it.each(V.editions.map((c, i) => [i, JSON.stringify(c.edit).slice(0, 80), c] as const))(
    "%i %s",
    async (_i, _n, c) => {
      const edit = readEdits([c.edit])?.[0];
      if (edit === undefined || retired(c.texte, c.edit)) return;
      const sortie = await sortieTs(c.texte, edit);
      const python =
        ("erreur" in c.sortie && ["PatternError", "IndexError"].includes(c.sortie.erreur)) ||
        ("valueerror" in c.sortie && /^(regex: bad pattern|anchor: bad regex) \(/u.test(c.sortie.valueerror));
      if (python) {
        // le moteur est celui de JavaScript : même refus (code bad_regex), détail propre au moteur
        expect(sortie).toMatchObject({
          valueerror: expect.stringMatching(
            /^(regex: bad (pattern|replacement)|anchor: bad regex) \(/u,
          ) as unknown,
          err: { ok: false, error: "bad_regex" },
        });
        return;
      }
      expect(sortie).toEqual(c.sortie);
    },
  );
});

describe("_order_multi_edits (vecteurs)", () => {
  it("the batches refused at the argument boundary are exactly the retired ones", () => {
    expect(V.lots.flatMap((c, i) => (readEdits(c.lot) === null ? [i] : []))).toEqual(REFUSED_BATCHES);
  });

  it.each(V.lots.map((c, i) => [i, c] as const))("lot %i", (_i, c) => {
    const edits = readEdits(c.lot);
    if (edits === null) return;
    let sortie: unknown;
    try {
      sortie = { ordre: ordonnerMulti(edits).map(([i]) => i) };
    } catch (e) {
      sortie = { valueerror: (e as Error).message };
    }
    expect(sortie).toEqual(c.sortie);
  });
});

describe("aides pures (vecteurs)", () => {
  it("_flexible_block_matches", () => {
    for (const c of V.souples)
      expect(
        blocsSouples(c.texte, c.cible).map(([s, e, op, p]) => [
          enPoints(c.texte, s),
          enPoints(c.texte, e),
          op,
          p,
        ]),
        JSON.stringify([c.texte, c.cible]),
      ).toEqual(c.blocs);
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
    // Retired cases: those with an astral character count code points in the vector, `_trunc` now counts UTF-16 units.
    for (const c of V.tronque.filter((x) => !x.s.includes("😀")))
      expect(tronquer(c.s, c.n)).toEqual(c.sortie);
    expect(tronquer("é😀xyz", 2)).toEqual(["é\n...[truncated: 5 chars omitted of 6]", true]);
    for (const c of V.lignes) expect(formaterLignes(c.lignes, c.debut, c.num)).toBe(c.sortie);
  });

  // écart voulu au Python : codes stables (codeStable), textes destinés au modèle en anglais, lignes des occurrences ; vecteurs mis à jour.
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
    const edits = readEdits([edit]);
    if (edits?.[0] === undefined) throw new Error("edit refused");
    return edits[0];
  };

  it("an anchor inserts after the line it is on", async () => {
    const edit = one({ action: "anchor", anchor_str: "one", position: "after", content: "new" });
    expect(await appliquerEdition("one\rtwo\nthree", edit, fil)).toEqual([
      "one\rnew\ntwo\nthree",
      { action: "anchor", position: "after", anchor_line: 1, occurrence: 1 },
    ]);
  });

  it("a whitespace-tolerant str_replace finds its block in a file whose lines end with \\r alone", async () => {
    const texte = "def f():\r    return 1\r\rx = 2\r";
    expect(blocsSouples(texte, "def f():  \n    return 1\n")).toEqual([[0, 22, "", ""]]);
    const edit = one({
      action: "str_replace",
      old_str: "def f():  \n    return 1\n",
      new_str: "def g():\n    return 2\n",
    });
    expect(await appliquerEdition(texte, edit, fil)).toEqual([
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
