// SPDX-License-Identifier: MIT
/** apps/core/test/memory/outil.test.ts — corps des outils `memory` et `session_search` rejoués sur les vecteurs Python (migration-kit/vecteurs/memoire_outil.py) : résultats, fichiers, journal et audit. */
import "../moteur-environnement";

import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { pyJsonDumps, isErrno } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { parseToolArguments } from "@elpis/mcp-tools";

import { StoreBusyError } from "../../src/memory/magasin";
import type { MarkdownStore } from "../../src/memory/magasin";
import * as memoryJournal from "../../src/memory/journal";
import {
  fmtEntry,
  identiteMemoire,
  isoDay,
  limitesMemoire,
  memory,
  sessionSearch,
  safeChatIdOutil,
  safeUsernameOutil,
} from "../../src/memory/outil";
import {
  memoryArgumentsSchema,
  sessionSearchArgumentsSchema,
} from "../../src/memory/memory-arguments-schema";
import type { ArgsMemoire, ArgsSessionSearch, DependancesMemoire } from "../../src/memory/outil";
import { storeFor } from "../../src/memory/portee";
import { astral, lireVecteurs } from "../vecteurs-moteur";
import { sansCompteurs } from "./aides-astral";
import { remplirSessions } from "./aides-sessions";
import type { SpecSessions } from "./aides-sessions";

/** Les vecteurs datent les messages en heure de Paris (jour local, pas jour UTC). */
process.env["TZ"] = "Europe/Paris";

interface Etape {
  outil: "memory" | "session_search";
  meta: { username?: string; chat_id?: string };
  args: Record<string, unknown>;
  limites?: [number, number];
  occupe?: boolean;
  indisponible?: boolean;
  erreur_compte?: boolean;
  journal_bloque?: boolean;
}

const V = lireVecteurs<{
  spec: { base: Omit<SpecSessions, "recherches">; etapes: Etape[] };
  etapes: {
    resultat: Record<string, unknown>;
    info: string[];
    compte: string;
    fichiers: Record<string, string | null>;
  }[];
  journaux: Record<string, string[]>;
  audits: Record<string, string[]>;
  aides: {
    noms: { entree: string | null; outil: string; sandbox: string }[];
    chats: { entree: string | null; outil: string; toolkit: string }[];
    fmt_entry: { id: string; texte: unknown; sortie: string }[];
    jours: { entree: unknown; sortie: string }[];
  };
}>("memoire-outil");

/** Sérialisation à la Python : un flottant entier (`usage_pct` 0.0) s'écrit comme dans le vecteur. */
const enJson = (v: unknown): unknown => JSON.parse(pyJsonDumps(v));

/** A JSONL line read as JSON, its date and write id neutralized as the Python script does (compared on values: the recording is Python's spelling). */
function neutral(line: string): unknown {
  const v = JSON.parse(line) as Record<string, unknown>;
  return { ...v, ...("ts" in v ? { ts: 0 } : {}), ...("op" in v ? { op: "OP" } : {}) };
}

/** The lines of the file, read with `neutral`. */
async function lignes(chemin: string): Promise<unknown[]> {
  let texte: string;
  try {
    texte = await readFile(chemin, "utf8");
  } catch (e) {
    if (!isErrno(e, "ENOENT")) throw e;
    return [];
  }
  return texte
    .split("\n")
    .filter((l) => l)
    .map(neutral);
}

/** Steps of the vectors that pin a tolerance of the function called directly (a value read after case folding or unquoting, a text, a number or a boolean standing for another type), refused or read otherwise by the tool schema: not replayed. */
const RETIRED_STEPS: ReadonlySet<number> = new Set([12, 13, 16, 51, 52, 53, 54, 59, 63, 85, 86, 87, 88, 89]);

/** Steps that wrote with such a tolerance: replayed with the exact form the schema accepts, the state they leave is the same. */
const EXACT_FORMS: Readonly<Record<number, Record<string, unknown>>> = {
  2: { store: "user" },
  14: { action: "add", store: "memory" },
  15: { action: "add", store: "user" },
  17: { store: "memory" },
};

function memoryArgs(args: Record<string, unknown>, step: number): ArgsMemoire {
  const r = parseToolArguments("memory", memoryArgumentsSchema, { ...args, ...EXACT_FORMS[step] });
  if (!r.ok) throw new Error(JSON.stringify(r.refusal));
  return r.value;
}

function searchArgs(args: Record<string, unknown>): ArgsSessionSearch {
  const r = parseToolArguments("session_search", sessionSearchArgumentsSchema, args);
  if (!r.ok) throw new Error(JSON.stringify(r.refusal));
  return r.value;
}

describe("outils memory et session_search rejoués sur les vecteurs Python", () => {
  let t: BaseDeTest;
  let racine: string;

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await remplirSessions(t.base, { ...V.spec.base, recherches: [] });
    racine = await mkdtemp(path.join(os.tmpdir(), "elpis-outil-"));
  });
  afterAll(async () => {
    await t.fermer();
    await rm(racine, { recursive: true, force: true });
  });

  it("chaque appel rend le même résultat (clés dans le même ordre), les mêmes fichiers, les mêmes messages d'information ; journal et audit identiques", async () => {
    expect(V.spec.etapes.length).toBe(V.etapes.length);
    const comptes: string[] = [];
    const comptesAstral = new Set<string>();
    for (const [i, e] of V.spec.etapes.entries()) {
      const attendu = V.etapes[i];
      if (!attendu) throw new Error(`étape ${i} absente du vecteur`);
      if (RETIRED_STEPS.has(i)) continue;
      const identite = { username: e.meta.username || "guest", chatId: e.meta.chat_id || "" };
      const infos: string[] = [];
      let dump: Record<string, unknown>;
      const dossier = path.join(racine, attendu.compte, "memory");
      if (e.journal_bloque) await mkdir(path.join(dossier, ".journal.jsonl"), { recursive: true });
      try {
        if (e.outil === "memory") {
          const dep: DependancesMemoire = {
            racine,
            limites: () => e.limites ?? [2200, 1375],
            info: (m) => void infos.push(m),
          };
          if (e.occupe) {
            dep.magasin = (kind, username, scope, [memoryLimit, userLimit]) => {
              const s = storeFor(kind, username, scope, racine, { memoryLimit, userLimit });
              const occupe = (): Promise<never> => Promise.reject(new StoreBusyError("verrou occupé"));
              return Object.assign(s, {
                add: occupe,
                replace: occupe,
                remove: occupe,
                rewrite: occupe,
              }) as MarkdownStore;
            };
          }
          if (e.indisponible) {
            dep.magasin = () => {
              throw new Error("boom");
            };
          }
          dump = await memory(dep, identite, memoryArgs(e.args, i));
        } else {
          dump = await sessionSearch(
            {
              base: t.base,
              idUtilisateur: async (nom) => {
                if (e.erreur_compte) throw new Error("base indisponible");
                const r = await t.base.get<{ id: number }>("SELECT id FROM users WHERE username = ?", [nom]);
                return r ? Number(r.id) : null;
              },
            },
            identite,
            searchArgs(e.args),
          );
        }
      } finally {
        if (e.journal_bloque)
          await rm(path.join(dossier, ".journal.jsonl"), { recursive: true, force: true });
      }
      if (typeof dump["op"] === "string" && dump["op"]) {
        expect(
          (await memoryJournal.records(dossier)).some((r) => r["op"] === dump["op"]),
          `étape ${i} : op absent du journal`,
        ).toBe(true);
        dump["op"] = "OP";
      }
      const obtenu = enJson(dump) as Record<string, unknown>;
      if (astral(attendu.fichiers))
        expect(sansCompteurs(obtenu), `étape ${i} ${JSON.stringify(e)}`).toEqual(
          sansCompteurs(attendu.resultat),
        );
      else expect(obtenu, `étape ${i} ${JSON.stringify(e)}`).toEqual(attendu.resultat);
      expect(Object.keys(obtenu), `étape ${i} : ordre des clés`).toEqual(Object.keys(attendu.resultat));
      if (astral(attendu.fichiers))
        expect(sansCompteurs(infos), `étape ${i} : info`).toEqual(sansCompteurs(attendu.info));
      else expect(infos, `étape ${i} : info`).toEqual(attendu.info);
      if (e.outil === "memory") {
        const fichiers: Record<string, string | null> = {};
        for (const nom of ["MEMORY.md", "USER.md"])
          fichiers[nom] = await readFile(path.join(dossier, nom), "utf8").catch((e: unknown) => {
            if (!isErrno(e, "ENOENT")) throw e;
            return null;
          });
        expect(fichiers, `étape ${i} : fichiers`).toEqual(attendu.fichiers);
      }
      if (astral(attendu.fichiers)) comptesAstral.add(attendu.compte);
      if (!comptes.includes(attendu.compte)) comptes.push(attendu.compte);
    }
    for (const c of comptes) {
      const dossier = path.join(racine, c, "memory");
      expect(await lignes(path.join(dossier, ".journal.jsonl")), `journal de ${c}`).toEqual(
        (V.journaux[c] ?? []).map(neutral),
      );
      const audit = await lignes(path.join(dossier, ".audit.jsonl"));
      if (comptesAstral.has(c))
        expect(audit.map(sansCompteurs), `audit de ${c}`).toEqual(
          (V.audits[c] ?? []).map((l) => sansCompteurs(neutral(l))),
        );
      else expect(audit, `audit de ${c}`).toEqual((V.audits[c] ?? []).map(neutral));
    }
  });
});

const LINE_SEPARATORS = ["\v", "\f", "\u001c", "\u001d", "\u001e", "\u0085", "\u2028", "\u2029"];

describe("aides des outils (vecteurs Python)", () => {
  it("noms de compte et de chat : memory_tools d'abord comme Python, puis la chaîne complète get_username → _identity", async () => {
    for (const n of V.aides.noms) {
      expect(safeUsernameOutil(n.entree), String(n.entree)).toBe(n.outil);
      expect(identiteMemoire({ username: n.entree ?? "", chatId: "" })[0], String(n.entree)).toBe(
        safeUsernameOutil(n.sandbox),
      );
    }
    for (const c of V.aides.chats) {
      expect(safeChatIdOutil(c.entree), String(c.entree)).toBe(c.outil);
      expect(identiteMemoire({ username: "a", chatId: c.entree ?? "" })[1], String(c.entree)).toBe(
        safeChatIdOutil(c.toolkit),
      );
    }
  });

  it("_fmt_entry et _iso_day", () => {
    // Retired rows: the first line ends at "\n" or "\r" only, not at U+2028 or the other separators of Python's `splitlines`; an entry that is not text was read through Python's `str(text or "")`.
    for (const c of V.aides.fmt_entry)
      if (
        typeof c.texte === "string" &&
        !astral(c.texte) &&
        !LINE_SEPARATORS.some((x) => String(c.texte).includes(x))
      )
        expect(fmtEntry(c.id, c.texte), JSON.stringify(c.texte)).toBe(c.sortie);
    // Retired rows: a timestamp that is text, a boolean or a list was read through Python's float(); the rows hold a REAL number.
    for (const c of V.aides.jours)
      if (typeof c.entree === "number") expect(isoDay(c.entree), JSON.stringify(c.entree)).toBe(c.sortie);
  });

  it("limitesMemoire suit la config du process", () => {
    const restaurer = surchargerConfig({ MEMORY_MD_CHAR_LIMIT: 3000.9, USER_MD_CHAR_LIMIT: 500 });
    try {
      expect(limitesMemoire()).toEqual([3000, 500]);
    } finally {
      restaurer();
    }
  });
});

describe("droits sur un autre compte", () => {
  let t: BaseDeTest;
  let racine: string;

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await remplirSessions(t.base, { ...V.spec.base, recherches: [] });
    racine = await mkdtemp(path.join(os.tmpdir(), "elpis-droits-"));
  });
  afterAll(async () => {
    await t.fermer();
    await rm(racine, { recursive: true, force: true });
  });

  const dep = (): { base: BaseDeTest["base"]; idUtilisateur: (n: string) => Promise<number | null> } => ({
    base: t.base,
    idUtilisateur: async (nom) => {
      const r = await t.base.get<{ id: number }>("SELECT id FROM users WHERE username = ?", [nom]);
      return r ? Number(r.id) : null;
    },
  });

  it("memory écrit chez le compte de l'identité ; les arguments qui désignent un compte sont refusés par le schéma", async () => {
    const piege = {
      action: "add",
      store: "memory",
      content: "note d'alice",
      username: "bob",
      user: "bob",
      user_id: 2,
      scope: "bob",
      chat_id: "d1",
    };
    const refus = parseToolArguments("memory", memoryArgumentsSchema, piege);
    expect(refus.ok ? "" : String(refus.refusal["message"])).toContain("username: unknown argument");
    const r = await memory(
      { racine, limites: () => [2200, 1375] },
      { username: "alice", chatId: "c1" },
      memoryArgs({ action: "add", store: "memory", content: "note d'alice" }, -1),
    );
    expect(r["ok"]).toBe(true);
    expect(await readFile(path.join(racine, "alice", "memory", "MEMORY.md"), "utf8")).toBe("note d'alice");
    await expect(readFile(path.join(racine, "bob", "memory", "MEMORY.md"), "utf8")).rejects.toThrow();
  });

  it("un nom de compte à chemin piégé reste dans le dossier des bacs", async () => {
    for (const username of ["../../etc", "/etc/passwd", "alice/../bob", "..", "a\\..\\b"]) {
      const r = await memory(
        { racine, limites: () => [2200, 1375] },
        { username, chatId: "" },
        memoryArgs({ action: "add", store: "user", content: "x" }, -1),
      );
      expect(r["ok"], username).toBe(true);
    }
    for (const d of await readdir(racine)) expect(d).toMatch(/^[A-Za-z0-9_-]+$/u);
  });

  it("session_search ne lit que les messages du compte de l'identité, ref d'un autre compte compris", async () => {
    const piege = { query: "café", username: "bob", user_id: 2 };
    const refus = parseToolArguments("session_search", sessionSearchArgumentsSchema, piege);
    expect(refus.ok).toBe(false);
    const alice = await sessionSearch(
      dep(),
      { username: "alice", chatId: "c1" },
      searchArgs({ query: "café" }),
    );
    const refs = (alice["matches"] as { ref: number }[]).map((m) => m.ref);
    expect(refs).toEqual([4]);
    const bob = await sessionSearch(dep(), { username: "bob", chatId: "d1" }, searchArgs({ query: "café" }));
    expect((bob["matches"] as { ref: number }[]).map((m) => m.ref)).toEqual([9]);
    const lecture = await sessionSearch(dep(), { username: "alice", chatId: "c1" }, searchArgs({ ref: 9 }));
    expect(lecture).toMatchObject({ ok: false, error: "unknown_ref" });
    const sienne = await sessionSearch(dep(), { username: "bob", chatId: "d1" }, searchArgs({ ref: 9 }));
    expect(sienne).toMatchObject({ ok: true, count: 1 });
  });

  it("ref et limit hors de la plage : ref inconnue citée en entier, limit bornée ; au-delà de 2^53 le schéma refuse", async () => {
    const d = dep();
    const identite = { username: "alice", chatId: "c1" };
    const lecture = await sessionSearch(d, identite, searchArgs({ query: "nginx", ref: 10 ** 15 }));
    expect(lecture).toMatchObject({
      ok: false,
      error: "unknown_ref",
      message: "no passage with ref 1000000000000000",
    });
    const haut = await sessionSearch(d, identite, searchArgs({ query: "plafond", limit: 10 ** 15 }));
    expect(haut["count"]).toBe(20);
    const bas = await sessionSearch(d, identite, searchArgs({ query: "plafond", limit: -(10 ** 15) }));
    expect(bas["count"]).toBe(1);
    for (const args of [{ ref: 10n ** 20n }, { limit: 10n ** 20n }])
      expect(parseToolArguments("session_search", sessionSearchArgumentsSchema, args).ok).toBe(false);
  });

  it("rows of the vectors that the tool schema refuses or reads otherwise", () => {
    for (const args of [
      { action: "memorize", store: "memory" },
      { action: null, store: "memory" },
      { action: "re-place", store: "memory" },
      { query: "nginx", limit: true },
      { query: "nginx", limit: 2.5 },
      { query: "nginx", limit: null },
      { query: null },
      { query: 5 },
      { ref: 2.5, query: "nginx" },
      { ref: true, query: "nginx" },
    ])
      expect(
        parseToolArguments(
          "action" in args ? "memory" : "session_search",
          "action" in args ? memoryArgumentsSchema : sessionSearchArgumentsSchema,
          args,
        ).ok,
        JSON.stringify(args),
      ).toBe(false);
    expect(searchArgs({ query: "nginx", limit: "7" }).limit).toBe(7);
    expect(searchArgs({ query: "nginx", ref: "3" }).ref).toBe(3);
  });
});
