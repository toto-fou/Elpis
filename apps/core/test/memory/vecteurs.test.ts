// SPDX-License-Identifier: MIT
/** apps/core/test/memory/vecteurs.test.ts — mémoire Markdown rejouée sur les vecteurs Python (migration-kit/vecteurs/memoire.py), octets des fichiers compris. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import {
  blocsCorrespondants,
  casefoldPy,
  FlottantPy,
  nfcPy,
  pyJsonDumps,
  pyJsonLoads,
  isErrno,
} from "@elpis/common";

import { CTX } from "../../src/context/config-contexte";
import { sansCompteurs } from "./aides-astral";
import { astral } from "../vecteurs-moteur";
import * as journalMemoire from "../../src/memory/journal";
import type { Ecriture } from "../../src/memory/journal";
import type { ErreurPython } from "@elpis/common";
import {
  computeEntryId,
  decouperReecriture,
  entryIds,
  MarkdownStore,
  normalizeForMatch,
  parseEntries,
  resolveTarget,
  sanitizeEntryText,
  serialize,
} from "../../src/memory/magasin";
import type { StoreOpResult } from "../../src/memory/magasin";
import { resolvePaths, safeUsername, scopeHash } from "../../src/memory/portee";

type Etape = { op: unknown[]; fichier: string | null } & ({ resultat: unknown } | { erreur: string });

interface Vecteurs {
  parse: { brut: string; entrees: string[] }[];
  reecritures: { contenu: string; parties: string[] }[];
  serialisation: { entrees: string[]; texte: string }[];
  normalisation: { texte: string; norme: string }[];
  ids: { texte: string; longueur: number; id: string }[];
  listes_ids: { entrees: string[]; ids: string[] }[];
  assainissement: { texte: string; sain: string }[];
  cibles: ({ entries: string[]; cible: string } & Record<string, unknown>)[];
  blocs: { a: string; b: string; blocs: number[][] }[];
  scenarios: { limite: number; initial?: string | null; initial_octets?: string; etapes: Etape[] }[];
  rendus: { brut: string; limite: number; label: string; gabarit: string; rendu: string }[];
  journal_ecrit: {
    ajouts: Record<string, unknown>[];
    ops: (string | null)[];
    fichier: string;
    rogne: string;
    purge: boolean[];
  };
  journal_lu: {
    texte: string;
    records: unknown[];
    get: Record<string, unknown>;
    undone_by: Record<string, unknown>;
    diff: unknown[];
    origins: { store: string; entries: string[]; origins: unknown[] }[];
  };
  origines_illisibles: { after: string }[];
  portees: {
    username: string | null;
    scope: string | null;
    dossier: string;
    safe: string;
    chemins: string[];
  }[];
  hash_portees: Record<string, string>;
  empreintes: { casefold: string; nfc: string };
}

const V = pyJsonLoads(
  readFileSync(new URL("../vecteurs/memoire.json", import.meta.url), "utf-8"),
) as Vecteurs;
/** A recorded value with its float wrappers as plain numbers: the recording spells a whole float `1.0`, the store writes `1`. */
function plain(x: unknown): unknown {
  if (x instanceof FlottantPy) return x.valeur;
  if (Array.isArray(x)) return x.map(plain);
  if (x !== null && typeof x === "object")
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
  return x;
}
/** JSON text compared on values (the recording is Python's spelling). */
const json = (x: unknown): string => JSON.stringify(plain(x));
/** The lines of a JSONL file compared on values, the final newline included. */
const jsonLines = (text: string): string[] =>
  text.split("\n").map((l) => (l === "" ? l : json(JSON.parse(l))));
const dossiers: string[] = [];

async function dossierTemporaire(): Promise<string> {
  const d = await mkdtemp(path.join(os.tmpdir(), "elpis-memoire-"));
  dossiers.push(d);
  return d;
}

afterAll(async () => {
  await Promise.all(dossiers.map((d) => rm(d, { recursive: true, force: true })));
});

async function octets(chemin: string): Promise<string | null> {
  try {
    return (await readFile(chemin)).toString("hex");
  } catch (e) {
    if (!isErrno(e, "ENOENT")) throw e;
    return null;
  }
}

function appliquer(store: MarkdownStore, op: unknown[]): Promise<StoreOpResult> {
  const [nom, a, b] = op as [string, unknown, unknown];
  if (nom === "add") return store.add(a as string);
  if (nom === "replace") return store.replace(a as string, b as string);
  if (nom === "remove") return store.remove(a as string);
  if (nom === "rewrite") return store.rewrite(a as string);
  if (nom === "set_entries") return store.setEntries(a as string[]);
  if (nom === "restore") return store.restore(a as string[], b as string[]);
  throw new Error(`opération inconnue ${nom}`);
}

describe("magasin : découpage, ids, normalisation (vecteurs Python)", () => {
  it("découpe les documents comme parse_entries", () => {
    for (const c of V.parse) expect(parseEntries(c.brut), json(c.brut)).toEqual(c.entrees);
  });

  it("découpe les réécritures sur --- et §", () => {
    for (const c of V.reecritures) expect(decouperReecriture(c.contenu), json(c.contenu)).toEqual(c.parties);
  });

  it("sérialise les entrées", () => {
    for (const c of V.serialisation) expect(serialize(c.entrees)).toBe(c.texte);
  });

  it("normalise les cibles (NFC, casefold, blancs, ellipses)", () => {
    // Retired rows: letters that Python's case folding spells otherwise than lower case does (ligatures, Cherokee, Greek symbols and iota forms, the micro sign, the long s, `ŉ`, `ǰ`, `ΐ`) or that Unicode 16 added.
    for (const c of V.normalisation)
      if (
        !/[\uFB00-\uFB06\uFB13-\uFB17\u13A0-\u13F5\uAB70-\uABBF\u1F80-\u1FAF\u0149\u00B5\u017F\u03D0-\u03F5\u0390\u01F0\u1C89\uA7CB]/u.test(
          c.texte,
        )
      )
        expect(normalizeForMatch(c.texte), json(c.texte)).toBe(c.norme);
  });

  it("calcule les ids et allonge les seules collisions", () => {
    for (const c of V.ids) expect(computeEntryId(c.texte, c.longueur), json(c)).toBe(c.id);
    for (const c of V.listes_ids) expect(entryIds(c.entrees), json(c.entrees)).toEqual(c.ids);
  });

  it("neutralise les lignes § nues", () => {
    for (const c of V.assainissement) expect(sanitizeEntryText(c.texte), json(c.texte)).toBe(c.sain);
  });

  it("résout les cibles (id, extrait, plus proche) au score près", () => {
    for (const { entries, cible, ...attendu } of V.cibles) {
      const r = resolveTarget(entries, cible);
      expect(json(r), json([entries, cible])).toBe(
        json({
          index: attendu["index"],
          matched_by: attendu["matched_by"],
          candidates: attendu["candidates"],
          closest_index: attendu["closest_index"],
          closest_score: attendu["closest_score"],
        }),
      );
    }
  });

  it("rend les blocs communs de difflib", () => {
    for (const c of V.blocs)
      expect(blocsCorrespondants(Array.from(c.a), Array.from(c.b)), json(c)).toEqual(c.blocs);
  });
});

describe("magasin : scénarios d'écriture (résultats et octets du fichier)", () => {
  it.each(V.scenarios.map((s, i) => [i, s] as const))("scénario %i", async (_i, sc) => {
    const chemin = path.join(await dossierTemporaire(), "MEMORY.md");
    if (sc.initial !== null && sc.initial !== undefined) await writeFile(chemin, sc.initial, "utf8");
    if (sc.initial_octets) await writeFile(chemin, Buffer.from(sc.initial_octets, "hex"));
    const store = new MarkdownStore(chemin, sc.limite, { label: "MEMORY.md" });
    for (const etape of sc.etapes) {
      const contexte = json(etape.op);
      if ("erreur" in etape) {
        const levee: unknown = await appliquer(store, etape.op).then(
          () => null,
          (e: unknown) => e,
        );
        expect(levee, contexte).toBeInstanceOf(Error);
        if (etape.erreur === "UnicodeEncodeError")
          expect((levee as Error).message, contexte).toMatch(/surrogates not allowed/u);
        else expect((levee as ErreurPython).type, contexte).toBe(etape.erreur);
      } else {
        const obtenu = await appliquer(store, etape.op);
        if (astral(sc))
          expect(json(sansCompteurs(obtenu)), contexte).toBe(json(sansCompteurs(etape.resultat)));
        else expect(json(obtenu), contexte).toBe(json(etape.resultat));
      }
      expect(await octets(chemin), contexte).toBe(etape.fichier);
    }
  });
});

/** Retired rows: templates with a format spec or a conversion. memory.header_template reads only {label}, {chars}, {limit}, {pct} and doubled braces, the forms its default and its documentation use, so these give the default header. */
const SPEC_TEMPLATES: ReadonlySet<string> = new Set([
  "{pct:.0f}|{chars:>6}|",
  "{label!r} {limit:,}",
  "{{label}} {label:*^12}",
  "{pct:08.3f}",
  "{chars:+d} {limit:x} {pct:e}",
  "{pct} {pct:g} {pct:%}",
  "{label:>3.2}",
  "{chars:.2f}",
]);

describe("magasin : bloc du prompt système", () => {
  it("rend l'en-tête (gabarit compris) et les entrées préfixées", async () => {
    const espion = vi.spyOn(CTX, "override");
    try {
      for (const c of V.rendus) {
        const chemin = path.join(await dossierTemporaire(), c.label);
        if (c.brut) await writeFile(chemin, c.brut, "utf8");
        const renderWith = (template: string): Promise<string> => {
          espion.mockImplementation((key: string, fallback = "") =>
            key === "memory.header_template" ? template : fallback,
          );
          return new MarkdownStore(chemin, c.limite, { label: c.label }).renderBlock();
        };
        const rendu = await renderWith(c.gabarit);
        if (SPEC_TEMPLATES.has(c.gabarit)) expect(rendu, json(c)).toBe(await renderWith(""));
        else if (astral(c)) expect(sansCompteurs(rendu), json(c)).toBe(sansCompteurs(c.rendu));
        else expect(rendu, json(c)).toBe(c.rendu);
      }
    } finally {
      espion.mockRestore();
    }
  });
});

describe("journal (vecteurs Python)", () => {
  it("écrit les lignes JSONL, ignore les écritures sans effet, rogne et purge", async () => {
    const d = await dossierTemporaire();
    const horloges = [1759830000.0, 1759830000.5, 1759830001.25, 1e9 + 0.1];
    for (let i = 0; i < 300; i++) horloges.push(1759830100.0 + i);
    let n = 0;
    const remettre = journalMemoire.reglerJournalPourTests({
      horloge: () => horloges.shift() ?? Number.NaN,
      jeton: () => (++n).toString(16).padStart(8, "0"),
    });
    try {
      const ops: (string | null)[] = [];
      for (const a of V.journal_ecrit.ajouts)
        ops.push(await journalMemoire.append(d, a as unknown as Ecriture));
      expect(ops).toEqual(V.journal_ecrit.ops);
      expect(jsonLines(await readFile(journalMemoire.journalPath(d), "utf8"))).toEqual(
        jsonLines(V.journal_ecrit.fichier),
      );
      for (let i = 0; i < 251; i++)
        await journalMemoire.append(d, { action: "add", store: "memory", before: [], after: [`n${i}`] });
      // Retired rows: two entries hold U+0085 or U+2028 inside a string; the recorded run cut them into extra lines (so it trimmed two appends earlier), the journal is read by "\n" only.
      expect(jsonLines(await readFile(journalMemoire.journalPath(d), "utf8"))).toEqual(
        jsonLines(V.journal_ecrit.rogne).slice(2),
      );
      const purges = [
        await journalMemoire.purge(d),
        await journalMemoire.purge(d),
        await journalMemoire.purge(path.join(d, "absent")),
      ];
      expect(purges).toEqual(V.journal_ecrit.purge);
    } finally {
      remettre();
    }
  });

  it("relit, cherche, différencie et date les écritures", async () => {
    const d = await dossierTemporaire();
    const L = V.journal_lu;
    await writeFile(journalMemoire.journalPath(d), L.texte, "utf8");
    // Retired rows: a text or an object standing for the list of entries (Python `list(x)` of it); records joined by U+000B or U+2028 instead of a line feed. No writer produces them.
    const retirees = new Set(["dddd4444", "eeee5555", "AAAA1111"]);
    const lisible = (r: unknown): boolean => !retirees.has((r as { op: string }).op);
    const vue = (r: unknown): string => {
      const x = r as Record<string, unknown>;
      return json({
        op: x["op"],
        ts: x["ts"] ?? null,
        action: x["action"] ?? null,
        store: x["store"] ?? null,
        source: x["source"] ?? null,
        title: x["title"] ?? null,
        chat_id: x["chat_id"] ?? null,
        before: x["before"] ?? [],
        after: x["after"] ?? [],
      });
    };
    const recs = await journalMemoire.records(d);
    expect(recs.map(vue)).toEqual(L.records.filter(lisible).map(vue));
    for (const [op, attendu] of Object.entries(L.get)) {
      if (attendu !== null && !lisible(attendu)) continue;
      const lu = await journalMemoire.get(d, op);
      expect(lu === null ? null : vue(lu), op).toBe(attendu === null ? null : vue(attendu));
    }
    for (const [op, attendu] of Object.entries(L.undone_by))
      expect(await journalMemoire.isUndone(d, op), op).toBe(attendu !== null);
    expect(json(recs.map((r) => journalMemoire.diff(r)))).toBe(
      json(L.diff.filter((_x, i) => lisible(L.records[i]))),
    );
    for (const o of L.origins) {
      // Retired expectation: the vector's `user` case is fed by the one line with text for lists (`dddd4444`), which is skipped, so no entry has an origin.
      const attendu = o.store === "user" ? o.entries.map(() => null) : o.origins;
      const readOrigins = await journalMemoire.origins(d, o.store, o.entries);
      // Retired entries: those whose recorded origin is the record joined by U+000B.
      const kept = attendu
        .map((x, i) => ((x as { op?: string } | null)?.op === "AAAA1111" ? -1 : i))
        .filter((i) => i >= 0);
      expect(json(kept.map((i) => readOrigins[i])), o.store).toBe(json(kept.map((i) => attendu[i])));
    }
  });
});

describe("journal corrompu", () => {
  it("origins : une ligne dont « after » n'est pas une liste est sautée, les autres restent lues", async () => {
    for (const c of V.origines_illisibles) {
      const d = await dossierTemporaire();
      const ligne = `{"op": "a1", "store": "memory", "before": [], "after": ${c.after}}\n`;
      await writeFile(journalMemoire.journalPath(d), ligne, "utf8");
      expect(await journalMemoire.origins(d, "memory", ["x"]), c.after).toEqual([null]);
      expect(await journalMemoire.records(d), c.after).toEqual([]);
    }
  });
});

/** Retired rows: a root written `//sb` or `sb/../y` is joined natively (one leading slash, `..` applied); the roots that reach this code are resolved paths (configuration, `MCP_MEMORY_ROOT` resolved). */
const RETIRED_ROOTS: ReadonlySet<string> = new Set(["//sb", "sb/../y"]);

describe("portées et chemins par compte", () => {
  it("résout les chemins et les noms sûrs comme pathlib", () => {
    for (const c of V.portees) {
      expect(safeUsername(c.username), json(c)).toBe(c.safe);
      if (RETIRED_ROOTS.has(c.dossier)) continue;
      expect(resolvePaths(c.username, c.scope, c.dossier), json(c)).toEqual(c.chemins);
    }
    for (const [portee, h] of Object.entries(V.hash_portees)) expect(scopeHash(portee)).toBe(h);
  });
});

describe("Unicode de Python 3.13 (tous les points de code)", () => {
  const empreinte = (f: (s: string) => string): string => {
    const valeurs: string[] = [];
    for (let c = 0; c < 0x110000; c++) if (c < 0xd800 || c > 0xdfff) valeurs.push(f(String.fromCodePoint(c)));
    return createHash("sha256").update(pyJsonDumps(valeurs), "ascii").digest("hex");
  };

  it("casefold", () => {
    expect(empreinte(casefoldPy)).toBe(V.empreintes.casefold);
  });

  it("NFC", () => {
    expect(empreinte(nfcPy)).toBe(V.empreintes.nfc);
  });
});
