// SPDX-License-Identifier: MIT
/** apps/core/test/memory/vecteurs.test.ts — Markdown memory replayed on the recording, file bytes included. */
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { blocsCorrespondants, isErrno } from "@elpis/common";

import { CTX } from "../../src/context/config-contexte";
import {
  append,
  diff,
  get,
  isUndone,
  journalPath,
  origins,
  purge,
  records,
  reglerJournalPourTests,
} from "../../src/memory/journal";
import type { Ecriture } from "../../src/memory/journal";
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
    undone_by: Record<string, boolean>;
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
}

const V = JSON.parse(readFileSync(new URL("../vecteurs/memoire.json", import.meta.url), "utf-8")) as Vecteurs;
/** A value as JSON text, for the failure messages and the key-order-sensitive comparisons. */
const json = (x: unknown): string => JSON.stringify(x);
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

describe("magasin : découpage, ids, normalisation (enregistrement)", () => {
  it("découpe les documents comme parseEntries", () => {
    for (const c of V.parse) expect(parseEntries(c.brut), json(c.brut)).toEqual(c.entrees);
  });

  it("découpe les réécritures sur --- et §", () => {
    for (const c of V.reecritures) expect(decouperReecriture(c.contenu), json(c.contenu)).toEqual(c.parties);
  });

  it("sérialise les entrées", () => {
    for (const c of V.serialisation) expect(serialize(c.entrees)).toBe(c.texte);
  });

  it("normalise les cibles (NFC, casefold, blancs, ellipses)", () => {
    for (const c of V.normalisation) expect(normalizeForMatch(c.texte), json(c.texte)).toBe(c.norme);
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
        expect((levee as Error).message, contexte).toBe(etape.erreur);
      } else {
        const obtenu = await appliquer(store, etape.op);
        expect(json(obtenu), contexte).toBe(json(etape.resultat));
      }
      expect(await octets(chemin), contexte).toBe(etape.fichier);
    }
  });
});

describe("magasin : bloc du prompt système", () => {
  it("rend l'en-tête (gabarit compris) et les entrées préfixées", async () => {
    const espion = vi.spyOn(CTX, "override");
    try {
      for (const c of V.rendus) {
        const chemin = path.join(await dossierTemporaire(), c.label);
        if (c.brut) await writeFile(chemin, c.brut, "utf8");
        espion.mockImplementation((key: string, fallback = "") =>
          key === "memory.header_template" ? c.gabarit : fallback,
        );
        const rendu = await new MarkdownStore(chemin, c.limite, { label: c.label }).renderBlock();
        expect(rendu, json(c)).toBe(c.rendu);
      }
    } finally {
      espion.mockRestore();
    }
  });
});

describe("journal (enregistrement)", () => {
  it("écrit les lignes JSONL, ignore les écritures sans effet, rogne et purge", async () => {
    const d = await dossierTemporaire();
    const horloges = [1759830000.0, 1759830000.5, 1759830001.25, 1e9 + 0.1];
    for (let i = 0; i < 300; i++) horloges.push(1759830100.0 + i);
    let n = 0;
    const remettre = reglerJournalPourTests({
      horloge: () => horloges.shift() ?? Number.NaN,
      jeton: () => (++n).toString(16).padStart(8, "0"),
    });
    try {
      const ops: (string | null)[] = [];
      for (const a of V.journal_ecrit.ajouts) ops.push(await append(d, a as unknown as Ecriture));
      expect(ops).toEqual(V.journal_ecrit.ops);
      expect(await readFile(journalPath(d), "utf8")).toBe(V.journal_ecrit.fichier);
      for (let i = 0; i < 251; i++)
        await append(d, { action: "add", store: "memory", before: [], after: [`n${i}`] });
      expect(await readFile(journalPath(d), "utf8")).toBe(V.journal_ecrit.rogne);
      const purges = [await purge(d), await purge(d), await purge(path.join(d, "absent"))];
      expect(purges).toEqual(V.journal_ecrit.purge);
    } finally {
      remettre();
    }
  });

  it("relit, cherche, différencie et date les écritures", async () => {
    const d = await dossierTemporaire();
    const L = V.journal_lu;
    await writeFile(journalPath(d), L.texte, "utf8");
    const recs = await records(d);
    expect(recs).toEqual(L.records);
    for (const [op, attendu] of Object.entries(L.get)) expect(await get(d, op), op).toEqual(attendu);
    for (const [op, attendu] of Object.entries(L.undone_by)) expect(await isUndone(d, op), op).toBe(attendu);
    expect(recs.map((r) => diff(r))).toEqual(L.diff);
    for (const o of L.origins) expect(await origins(d, o.store, o.entries), o.store).toEqual(o.origins);
  });
});

describe("journal corrompu", () => {
  it("origins : une ligne dont « after » n'est pas une liste est sautée, les autres restent lues", async () => {
    for (const c of V.origines_illisibles) {
      const d = await dossierTemporaire();
      const ligne = `{"op": "a1", "store": "memory", "before": [], "after": ${c.after}}\n`;
      await writeFile(journalPath(d), ligne, "utf8");
      expect(await origins(d, "memory", ["x"]), c.after).toEqual([null]);
      expect(await records(d), c.after).toEqual([]);
    }
  });
});

describe("portées et chemins par compte", () => {
  it("résout les chemins et les noms sûrs par compte", () => {
    for (const c of V.portees) {
      expect(safeUsername(c.username), json(c)).toBe(c.safe);
      expect(resolvePaths(c.username, c.scope, c.dossier), json(c)).toEqual(c.chemins);
    }
    for (const [portee, h] of Object.entries(V.hash_portees)) expect(scopeHash(portee)).toBe(h);
  });
});
