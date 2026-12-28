// SPDX-License-Identifier: MIT
/** apps/core/test/legacy/validation.test.ts — Pydantic 2.13's lax types and Python's `json.loads`: the recording freezes the output of the code (non-finite numbers written `{"nonFinite": "nan" | "inf" | "-inf"}`, bytes `{"$octets": hex}`). */
import { readFileSync } from "node:fs";

import { canonicalJson } from "@elpis/common";
import { ErreurJsonPy, ErreurLecturePy, pyJsonDumps, pyJsonLoadsOctets } from "@elpis/common/legacy";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { describe, expect, it } from "vitest";

import { analyserRequete } from "@elpis/http";
import { py, validerPy } from "@elpis/http/legacy";
import type { SchemaPy } from "@elpis/http/legacy";

interface Spec {
  t: string;
  i?: Spec;
}

interface CasType {
  entree: unknown;
  sortie?: unknown;
  erreurs?: unknown;
}

interface CasJson {
  nom?: string;
  octets: string;
  valeur?: unknown;
  erreur?: { msg: string; pos: number; lineno: number; colno: number; texte: string };
  exception?: string;
}

interface Vecteurs {
  types: { nom: string; spec: Spec; cas: CasType[] }[];
  json: CasJson[];
}

// Relu par `pyJsonLoadsOctets` : les objets à clés entières gardent leur ordre d'écriture (celui des erreurs 422).
const vecteurs = pyJsonLoadsOctets(
  readFileSync(new URL("../vecteurs/http_pydantic.json", import.meta.url)),
) as Vecteurs;

/** Marqueurs de l'enregistrement (`nonFinite`, `$octets`) vers valeurs JS, en place pour garder l'ordre des clés. */
function restaurer(v: unknown): unknown {
  if (Array.isArray(v)) {
    v.forEach((x, i) => (v[i] = restaurer(x)));
    return v;
  }
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.nonFinite === "string") return { nan: NaN, inf: Infinity, "-inf": -Infinity }[o.nonFinite];
    if (typeof o.$octets === "string") return Buffer.from(o.$octets, "hex");
    for (const k of Object.keys(o)) o[k] = restaurer(o[k]);
  }
  return v;
}

/** Valeurs JS vers l'encodage de l'enregistrement (objets ordinaires), pour comparer à l'identique. */
function encoder(v: unknown): unknown {
  if (typeof v === "number" && !Number.isFinite(v))
    return { nonFinite: Number.isNaN(v) ? "nan" : v > 0 ? "inf" : "-inf" };
  if (v instanceof Uint8Array) return { $octets: Buffer.from(v).toString("hex") };
  if (Array.isArray(v)) return v.map(encoder);
  if (v !== null && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encoder(x)]));
  }
  return v;
}

/** Valeur d'une clé quelconque, sans les membres d'`Object` que TypeScript prête à tout objet (`constructor`, `valueOf`). */
const champ = (o: unknown, cle: string): unknown => (o as Record<string, unknown>)[cle];

const apercu = (v: unknown): string => {
  const texte = JSON.stringify(encoder(v)) ?? String(v);
  return texte.length > 300 ? `${texte.slice(0, 300)}…` : texte;
};

function construire(spec: Spec): SchemaPy<unknown> {
  switch (spec.t) {
    case "int":
      return py.int();
    case "bool":
      return py.bool();
    case "str":
      return py.str();
    case "optional":
      return py.optional(construire(spec.i as Spec));
    case "list":
      return py.list(construire(spec.i as Spec));
  }
  throw new Error(`type inconnu : ${spec.t}`);
}

describe("types : TypeAdapter(T).validate_python(x, from_attributes=True)", () => {
  for (const type of vecteurs.types) {
    it(`${type.nom} (${type.cas.length} cas)`, () => {
      const schema = construire(type.spec);
      const ecarts: unknown[] = [];
      for (const cas of type.cas) {
        const entree = restaurer(cas.entree);
        const resultat = validerPy(schema, entree);
        const obtenu = resultat.ok
          ? { sortie: encoder(resultat.valeur) }
          : { erreurs: encoder(resultat.erreurs) };
        const attendu = encoder("sortie" in cas ? { sortie: cas.sortie } : { erreurs: cas.erreurs });
        try {
          expect(obtenu).toEqual(attendu);
        } catch {
          ecarts.push({ entree: apercu(cas.entree), attendu: apercu(attendu), obtenu: apercu(obtenu) });
        }
      }
      expect(ecarts).toEqual([]);
    });
  }
});

const LECTEURS: Readonly<Record<string, (octets: Buffer) => unknown>> = {
  "pyJsonLoadsOctets (JSON.parse vérifié)": pyJsonLoadsOctets,
};

describe("json.loads(octets) de Python", () => {
  it.each(Object.entries(LECTEURS))(`${vecteurs.json.length} cas, %s`, (_nom, lire) => {
    const ecarts: unknown[] = [];
    for (const cas of vecteurs.json) {
      let obtenu: unknown;
      try {
        obtenu = { valeur: encoder(lire(Buffer.from(cas.octets, "hex"))) };
      } catch (e) {
        if (e instanceof ErreurJsonPy) {
          obtenu = {
            erreur: { msg: e.msgPy, pos: e.pos, lineno: e.lineno, colno: e.colno, texte: e.message },
          };
        } else obtenu = { exception: e instanceof ErreurLecturePy ? e.nature : String(e) };
      }
      const attendu = encoder(
        cas.exception !== undefined
          ? { exception: cas.exception }
          : cas.erreur
            ? { erreur: cas.erreur }
            : { valeur: cas.valeur },
      );
      try {
        expect(obtenu).toEqual(attendu);
      } catch {
        ecarts.push({ octets: cas.octets.slice(0, 80), attendu: apercu(attendu), obtenu: apercu(obtenu) });
      }
    }
    expect(ecarts).toEqual([]);
  });

  it("objets sans prototype : __proto__, constructor et valueOf restent des clés, sur les deux chemins", () => {
    const texte = '{"__proto__": {"x": 1}, "constructor": 2, "valueOf": [{"toString": 3}]}';
    for (const lire of Object.values(LECTEURS)) {
      const v = lire(Buffer.from(texte)) as object;
      expect(Object.getPrototypeOf(v)).toBeNull();
      expect(Object.keys(v)).toEqual(["__proto__", "constructor", "valueOf"]);
      expect([champ(v, "constructor"), champ(champ(v, "__proto__"), "x")]).toEqual([2, 1]);
      expect(Object.getPrototypeOf((champ(v, "valueOf") as object[])[0])).toBeNull();
    }
    expect(Object.prototype).not.toHaveProperty("x");
  });
});

/** `pyJsonLoadsOctets` de 2,4 Mo en 30 000 petits objets : 40 ms mesurées (prépasse de profondeur comprise), seuil à dix fois. */
const SEUIL_2MO = 400;

describe("boîte à outils", () => {
  it("integer beyond 2^53, or infinite: valid, read as a JS number", () => {
    expect(validerPy(py.int(), "9007199254740993")).toEqual({ ok: true, valeur: 9007199254740992 });
    expect(validerPy(py.int(), Infinity)).toEqual({ ok: true, valeur: Infinity });
    expect(validerPy(py.int(), "1".repeat(400))).toEqual({ ok: true, valeur: Infinity });
  });

  it("rognage linéaire : 64 000 blancs entre deux lettres", () => {
    const texte = `x${" ".repeat(64_000)}x`;
    const debut = performance.now();
    expect(validerPy(py.int(), texte)).toMatchObject({ ok: false, erreurs: [{ type: "int_parsing" }] });
    expect(validerPy(py.int(), ` ${" ".repeat(64_000)}12${"\u3000".repeat(64_000)}`)).toMatchObject({
      valeur: 12,
    });
    expect(performance.now() - debut).toBeLessThan(100);
  });

  it("défaut : refusé dès la déclaration s'il n'est pas clonable, copié à chaque usage", () => {
    expect(() => py.int().defaut(() => 1)).toThrow(/could not be cloned/);
    expect(py.int().defaut(null).options.defaut?.()).toBeNull();
    const { defaut } = py.list(py.int()).defaut([1]).options;
    expect([defaut?.(), defaut?.()]).toEqual([[1], [1]]);
    expect(defaut?.()).not.toBe(defaut?.());
  });

  it("optional : .alias() et .defaut() posés avant ou après donnent le même schéma", () => {
    const paires: [SchemaPy<unknown>, SchemaPy<unknown>][] = [
      [py.optional(py.str().alias("chatId")), py.optional(py.str()).alias("chatId")],
      [py.optional(py.int().defaut(5)), py.optional(py.int()).defaut(5)],
      [py.optional(py.str().alias("chatId").defaut("z")), py.optional(py.str()).alias("chatId").defaut("z")],
    ];
    for (const [avant, apres] of paires) {
      expect([avant.options.alias, avant.options.defaut?.()]).toEqual([
        apres.options.alias,
        apres.options.defaut?.(),
      ]);
      for (const entree of ["x", null, 3, "3", {}])
        expect(validerPy(avant, entree), JSON.stringify(entree)).toEqual(validerPy(apres, entree));
    }
  });

  it("objets sans prototype acceptés par pyJsonDumps, canonicalJson et une colonne JSON de @elpis/db", async () => {
    const v = pyJsonLoadsOctets(
      Buffer.from('{"constructor": {"__proto__": [1]}, "valueOf": "é", "toString": null}'),
    );
    expect(Object.getPrototypeOf(v)).toBeNull();
    const texte = pyJsonDumps(v);
    expect(texte).toBe('{"constructor": {"__proto__": [1]}, "valueOf": "\\u00e9", "toString": null}');
    expect(canonicalJson(v)).toBe('{"constructor":{"__proto__":[1]},"toString":null,"valueOf":"é"}');
    const { base, fermer } = ouvrirBaseDeTest("sqlite");
    try {
      await base.exec("CREATE TABLE t (j TEXT NOT NULL)");
      await base.run("INSERT INTO t (j) VALUES (?)", [texte]);
      const ligne = await base.get<{ x: number; j: string }>(
        "SELECT json_extract(j, '$.constructor.__proto__[0]') AS x, j FROM t",
      );
      expect(ligne?.x).toBe(1);
      expect(pyJsonLoadsOctets(Buffer.from(ligne?.j ?? ""))).toEqual(v);
    } finally {
      await fermer();
    }
  });

  it("parse_qsl de Starlette : +, %XX, valeurs vides, clé sans =", () => {
    expect(analyserRequete("a=1+2&b=%C3%A9&c&&d=&e=%zz&%ff=x")).toEqual([
      ["a", "1 2"],
      ["b", "é"],
      ["c", ""],
      ["d", ""],
      ["e", "%zz"],
      ["\ufffd", "x"],
    ]);
  });

  it("décodeur JSON : 2 Mo sous dix fois le temps mesuré", () => {
    const gros = Buffer.from(
      JSON.stringify(
        Array.from({ length: 30_000 }, (_, i) => ({ i, t: "é😀 ".repeat(6), l: [1.5, null, true] })),
      ),
    );
    expect(gros.length).toBeGreaterThan(2_000_000);
    const debut = performance.now();
    const v = pyJsonLoadsOctets(gros) as unknown[];
    expect(v).toHaveLength(30_000);
    expect(performance.now() - debut).toBeLessThan(SEUIL_2MO);
  });
});
