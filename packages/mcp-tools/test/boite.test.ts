// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/boite.test.ts — boîte à outils des familles rejouée contre _toolkit.py (vecteurs), plus identité, battement et jumeaux. */
import { ErreurPython } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  asList,
  asStr,
  brancherSurchargesErreurs,
  clipText,
  err,
  foldConfusable,
  getChatId,
  getUsername,
  globMatch,
  Heartbeat,
  ok,
  twinMessage,
  unquote,
} from "../src/boite";
import { avecJeton } from "../src/contexte";
import type { ContexteAppel, OptionsJournal } from "../src/contexte";
import { jsonText, parseRelayedJson } from "../src/json-text";
import { ouvrirEnMemoire } from "../src/memoire";
import { ServeurOutils } from "../src/serveur";
import { ClientBrut } from "./aides";
import { detaguer, lireVecteurs, taguer } from "./vecteurs";

type Essai = { ok: unknown } | { erreur: string; message: string };

const V = lireVecteurs<{
  budgets: { texte: number; liste: number };
  ok: unknown[];
  err: unknown[];
  clip: ({ texte: unknown; max: number | null; label: string } & Essai)[];
  head_tail: ({ texte: unknown; tete: number; queue: number } & Essai)[];
  page: ({ items: unknown[]; offset: unknown; limit: unknown } & Essai)[];
  quelconques: {
    v: unknown;
    unquote: Essai;
    as_str: Essai;
    as_int: Essai;
    as_int_none: Essai;
    as_bool: Essai;
    as_bool_vrai: Essai;
    as_list: Essai;
    as_enum: Essai[];
    as_enum_strict: Essai[];
  }[];
  politiques: ({ politique: Record<string, unknown> } & Record<string, Essai>)[];
  tag_kw: unknown;
  glob: { rel: string; motif: string; ok: boolean }[];
  replis: { nom: string; pli: string }[];
  jumeaux: { paires: [string, string][]; message: string | null }[];
  titres: { nom: string; titre: string }[];
  chats: { v: unknown; id: string }[];
  json: { v: unknown; texte: string }[];
}>("boite");

/** Rejoue `f` et compare au vecteur : valeur (FlottantPy et bigint retagués) ou type d'erreur Python et message. */
function rejouer(f: () => unknown, attendu: Essai, titre: string): void {
  let obtenu: Essai;
  try {
    obtenu = { ok: taguer(f()) };
  } catch (e) {
    if (!(e instanceof ErreurPython)) throw e;
    obtenu = { erreur: e.type, message: e.message };
  }
  const voulu = "ok" in attendu ? { ok: taguer(detaguer(attendu.ok)) } : attendu;
  expect(obtenu, titre).toEqual(voulu);
}

describe("enveloppes et budgets (vecteurs _toolkit.py)", () => {
  it("default text budget", () => {
    expect(clipText("x".repeat(V.budgets.texte + 100)).indexOf("\n…[")).toBe(V.budgets.texte);
  });

  it("ok() et err() : ordre des clés, champs facultatifs, contexte qui écrase", () => {
    expect(V.ok).toEqual([ok(), ok({ todos: [1], total: 3 }), ok({ ok: false, x: null })]);
    const obtenus = [
      err("bad_path", "path is outside"),
      err("c", "m", { fix: "f", next_action: "n", retryable: true }),
      err("c", "m", {
        fix: "",
        next_action: null,
        retryable: false,
        valid_choices: ["a"],
        did_you_mean: "x",
      }),
      err("c", "m", { ok: true, error: "autre" }),
    ];
    expect(obtenus).toEqual(V.err);
    expect(obtenus.map((e) => Object.keys(e))).toEqual(V.err.map((e) => Object.keys(e as object)));
  });

  it("surcharge errors.<code> : message et correctif non vides seulement", () => {
    brancherSurchargesErreurs((code) => (code === "x" ? { message: "M", fix: "" } : null));
    try {
      expect(err("x", "m", { fix: "f" })).toEqual({ ok: false, error: "x", message: "M", fix: "f" });
      expect(err("y", "m")).toEqual({ ok: false, error: "y", message: "m" });
    } finally {
      brancherSurchargesErreurs(null);
    }
  });

  // Recorded cases retired by index: the text mixes astral characters and the recorded cut and counts are in code points (UTF-16 units now).
  const RETIRED_CLIPS = new Set([32, 33, 34, 35, 36, 37, 38, 39]);
  // A non-text value was turned into text by Python's str(); the text is the caller's to give.
  const isText = (c: { texte: unknown }): boolean => typeof detaguer(c.texte) === "string";
  it.each(V.clip.map((c, i) => [i, c] as const).filter(([i, c]) => !RETIRED_CLIPS.has(i) && isText(c)))(
    "clip_text %i",
    (_i, c) => {
      rejouer(() => clipText(detaguer(c.texte) as string, c.max, { label: c.label }), c, JSON.stringify(c));
    },
  );

  it("clip_text counts and cuts in UTF-16 units, never inside a surrogate pair", () => {
    // 'a' + 3 emoji = 7 units: a limit of 2 falls inside the first pair, so only 'a' is kept.
    const texte = "a😀😀😀";
    expect(clipText(texte, 2, { label: "x" })).toBe(
      "a\n…[x truncated: 6 characters omitted out of 7 — narrow the query (range, filter) to see the rest]",
    );
    expect(clipText(texte, 3, { label: "x" })).toBe(
      "a😀\n…[x truncated: 4 characters omitted out of 7 — narrow the query (range, filter) to see the rest]",
    );
    expect(clipText(texte, 7)).toBe(texte);
  });
});

/** A boolean, list or object of the vectors (not a tagged float or long integer). */
const nonText = (v: unknown): boolean =>
  typeof v === "boolean" ||
  Array.isArray(v) ||
  (v !== null && typeof v === "object" && !("$f" in v || "$i" in v));

describe("tolérance d'entrée (vecteurs)", () => {
  it.each(V.quelconques.map((q) => [JSON.stringify(q.v), q] as const))("%s", (_n, q) => {
    const v = detaguer(q.v);
    // Retired rows: a boolean, list or object was turned into text by Python's str().
    if (!nonText(q.v)) {
      rejouer(() => unquote(v), q.unquote, "unquote");
      rejouer(() => asStr(v, "def"), q.as_str, "as_str");
    }
    rejouer(() => asList(v), q.as_list, "as_list");
  });
});

describe("asList: a list written as JSON text", () => {
  it("reads plain JSON values: 1.0 as 1, an integer beyond 2^53 as its nearest double, text as is", () => {
    expect(asList('[1.0, "é", 9007199254740993]')).toEqual([1, "é", 9007199254740992]);
  });

  it("a bare NaN in the list reads as null", () => {
    expect(asList("[NaN, 1]")).toEqual([null, 1]);
  });

  it("a text that is not JSON is the one item", () => {
    expect(asList("[oops]")).toEqual(["[oops]"]);
  });
});

describe("unquote sur des guillemets imbriqués", () => {
  it("reste linéaire : 200 000 couches s'ôtent en moins d'une seconde", () => {
    const profond = '"'.repeat(100_000) + "x" + '"'.repeat(100_000);
    const debut = performance.now();
    expect(unquote(profond)).toBe("x");
    expect(unquote(`${"'“".repeat(5_000)} é ${"”'".repeat(5_000)}`)).toBe("é");
    expect(performance.now() - debut).toBeLessThan(1_000);
  });

  it("un caractère hors du plan de base seul n'est ni vidé ni coupé", () => {
    expect([unquote('"😀"'), unquote("😀"), unquote('"'), unquote("''")]).toEqual(["😀", "😀", '"', ""]);
  });
});

describe("glob, folds, twins, titles, chat ids, JSON (vectors)", () => {
  it("glob_match", () => {
    for (const g of V.glob) expect(globMatch(g.rel, g.motif), `${g.rel} ~ ${g.motif}`).toBe(g.ok);
  });

  it("_fold_confusable", () => {
    for (const r of V.replis) expect(foldConfusable(r.nom), r.nom).toBe(r.pli);
  });

  it("twin_message", () => {
    for (const j of V.jumeaux) expect(twinMessage(j.paires)).toBe(j.message);
  });

  it("_titleize (TitleFiller): titles that tools/list fills from the name", async () => {
    const s = new ServeurOutils({
      version: "1",
      limiteDebit: null,
      limiteConcurrence: null,
      taillePage: 100,
    });
    s.enregistrerFamille(
      "todo",
      V.titres.map((t) => ({
        nom: t.nom,
        famille: "todo",
        definition: { name: t.nom, description: "d", inputSchema: { type: "object", properties: {} } },
        arguments: z.object({}),
        traiter: () => ok(),
      })),
    );
    const connection = await ouvrirEnMemoire(s, {});
    try {
      const client = new ClientBrut(connection.transport);
      await client.demarrer();
      await client.initialiser();
      const tools = ((await client.requete("tools/list", {}))["result"] as Dict)["tools"] as Dict[];
      const titles = new Map(tools.map((o) => [o["name"], o["title"]]));
      for (const t of V.titres) expect(titles.get(t.nom), JSON.stringify(t.nom)).toBe(t.titre);
    } finally {
      await connection.fermer();
    }
  });

  it("_safe_chat_id", () => {
    // Retired rows: a non-text chat id was turned into text by Python's str().
    for (const c of V.chats)
      if (typeof c.v === "string")
        expect(getChatId({ meta: { chat_id: c.v } }, "default"), JSON.stringify(c.v)).toBe(c.id);
  });

  it("pydantic_core.to_json: the text of a tool result", () => {
    // Retired rows: NaN and infinities are written null, a float wrapper writes Python's repr (`1e-07`).
    const retired = (text: string): boolean => /NaN|Infinity|e-[1-9](?![0-9])/u.test(text);
    for (const j of V.json) if (!retired(j.texte)) expect(jsonText(detaguer(j.v)), j.texte).toBe(j.texte);
    expect(jsonText({ a: ["x\udfff"] })).toBe('{"a":["x\\udfff"]}');
  });

  it("a relayed JSON text is written back with every number as it was written", () => {
    const text = '{"a":[2.0,1e2,-0,0.1,12345678901234567890,7],"b":{"c":1.50},"d":"2.0"}';
    expect(jsonText(parseRelayedJson(text))).toBe(text);
    expect(jsonText({ option: parseRelayedJson("[1.0]"), n: 3 })).toBe('{"option":[1.0],"n":3}');
    expect(() => parseRelayedJson("[NaN]")).toThrow(SyntaxError);
  });
});

/** Contexte d'appel minimal : journal capturé. */
function contexte(meta: Record<string, unknown> | null): ContexteAppel & { journaux: unknown[] } {
  const journaux: unknown[] = [];
  const log = (message: string, o: OptionsJournal = {}): Promise<void> => {
    journaux.push({ message, ...o });
    return Promise.resolve();
  };
  return {
    nomOutil: "t",
    meta,
    famille: null,
    signal: new AbortController().signal,
    journaux,
    log,
    debug: (m, o) => log(m, { ...o, level: "debug" }),
    info: (m, o) => log(m, { ...o, level: "info" }),
    warning: (m, o) => log(m, { ...o, level: "warning" }),
    error: (m, o) => log(m, { ...o, level: "error" }),
    reportProgress: () => Promise.resolve(),
  };
}

describe("identité d'un appel", () => {
  const acces = (claims: Record<string, unknown>) => ({
    token: "t",
    client_id: "ext:bob",
    scopes: ["local-tools"],
    expires_at: null,
    claims,
  });

  it("jeton client prime sur le _meta ; jeton de service : _meta ; rien : argument hérité puis guest", () => {
    const ctx = contexte({ username: "Al.ice", chat_id: "c/1" });
    expect(avecJeton(acces({ username: "bob", trusted_meta: false }), () => getUsername(ctx))).toBe("bob");
    expect(avecJeton(acces({ trusted_meta: false }), () => getUsername(ctx))).toBe("extbob");
    expect(avecJeton(acces({ trusted_meta: true, username: "x" }), () => getUsername(ctx))).toBe("Alice");
    expect(getUsername(contexte({}), "carl")).toBe("carl");
    expect(getUsername(null)).toBe("guest");
    expect(getChatId(ctx)).toBe("c1");
    expect(getChatId(contexte({ chat_id: "" }), "")).toBe("default");
  });
});

describe("battement", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("notifie heartbeat avec call_id et log_token, s'arrête, rien sans contexte ni intervalle", async () => {
    vi.useFakeTimers();
    const ctx = contexte({ call_id: "c1", log_token: "l1" });
    const b = new Heartbeat(ctx, { intervalS: 1 });
    await b.avec(async () => {
      await vi.advanceTimersByTimeAsync(2_100);
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(b.ticks).toBe(2);
    expect(ctx.journaux[0]).toMatchObject({
      message: "heartbeat",
      level: "info",
      loggerName: "elpis.heartbeat",
      extra: { kind: "heartbeat", call_id: "c1", log_token: "l1" },
    });
    expect(new Heartbeat(null, { intervalS: 1 }).start()).toBeInstanceOf(Heartbeat);
    const zero = new Heartbeat(ctx, { intervalS: 0 }).start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(zero.ticks).toBe(0);
  });
});
