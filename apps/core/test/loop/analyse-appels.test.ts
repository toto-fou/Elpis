// SPDX-License-Identifier: MIT
/** apps/core/test/loop/analyse-appels.test.ts — appels d'outils écrits en texte : textes choisis et combinaisons tirées, chaque fonction comparée à la sortie enregistrée. */
import "../moteur-environnement";

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { parseJsonLongInts, stringifyExactInts } from "@elpis/common";

import {
  LAST_PARSE_DIAGNOSTIC,
  TOOL_MARKUP_TRACE_RE,
  cleanJsonText,
  extractToolCalls,
  looksLikePureToolCallText,
  parseGlmToolBlock,
  recoverToolCallsFromReasoning,
  stripParamValue,
  stripToolCallMarkup,
} from "../../src/loop/analyse-appels";

interface Cas {
  texte: string;
  extraction: unknown;
  nettoye: unknown;
  sans_balisage: unknown;
  pur: unknown;
  trace: unknown;
  reprise: unknown;
  reprise_connus: unknown;
  glm: unknown;
  parametre: unknown;
}

const V = parseJsonLongInts(
  readFileSync(new URL("../vecteurs/boucle-analyse.json", import.meta.url), "utf-8"),
) as { cas: Cas[] };
const CONNUS = new Set(["lire", "a", "f", "calc"]);

/** A value as JSON carries it (what a tool receives and the arguments text stores): Infinity is null, -0 is 0, an integer beyond 2^53 keeps its digits. */
function asJson(v: unknown): unknown {
  return v === undefined ? v : parseJsonLongInts(stringifyExactInts(v));
}

/** What a function returns, read like the recording (an integer beyond 2^53 as a bigint). */
function obtenir(f: () => unknown): unknown {
  return asJson(f());
}

describe("analyse des appels écrits en texte", () => {
  it.each(V.cas.map((c, i) => [i, c] as const))("cas %i", (_i, c) => {
    const t = c.texte;
    expect(
      obtenir(() => {
        const appels = extractToolCalls(t);
        return { appels, diagnostic: LAST_PARSE_DIAGNOSTIC };
      }),
    ).toStrictEqual(c.extraction);
    expect(obtenir(() => cleanJsonText(t))).toStrictEqual(c.nettoye);
    expect(obtenir(() => stripToolCallMarkup(t))).toStrictEqual(c.sans_balisage);
    expect(obtenir(() => looksLikePureToolCallText(t))).toStrictEqual(c.pur);
    expect(obtenir(() => TOOL_MARKUP_TRACE_RE.test(t))).toStrictEqual(c.trace);
    expect(obtenir(() => recoverToolCallsFromReasoning(t))).toStrictEqual(c.reprise);
    expect(obtenir(() => recoverToolCallsFromReasoning(t, CONNUS))).toStrictEqual(c.reprise_connus);
    expect(obtenir(() => parseGlmToolBlock(t))).toStrictEqual(c.glm);
    expect(obtenir(() => stripParamValue(t))).toStrictEqual(c.parametre);
  });

  it("valeur nulle : rien à extraire, texte rendu tel quel", () => {
    expect(extractToolCalls(null)).toBeNull();
    expect(stripToolCallMarkup(null)).toBeNull();
    expect(looksLikePureToolCallText(undefined)).toBe(false);
    expect(recoverToolCallsFromReasoning(null, CONNUS)).toEqual([]);
  });

  it("prose : mots JSON, emoji et objet appelant restent du texte, début d'appel cassé sans diagnostic", () => {
    const t =
      'Il vaut null, true ou false (NaN, Infinity, -Infinity) 😀 untrue nullx {"name":"lire","arguments":{"p":1}} fin';
    expect(extractToolCalls(t)).toBeNull();
    expect(LAST_PARSE_DIAGNOSTIC).toBe("");
    expect(extractToolCalls(`${"texte libre 😀 ".repeat(4000)}{"name": "lire"`)).toBeNull();
    expect(LAST_PARSE_DIAGNOSTIC).toBe("");
  });

  it("le diagnostic est remis à zéro à chaque appel", () => {
    extractToolCalls("<tool_call>{cassé</tool_call>");
    expect(LAST_PARSE_DIAGNOSTIC).toContain("could not be parsed");
    extractToolCalls("");
    expect(LAST_PARSE_DIAGNOSTIC).toBe("");
  });
});
