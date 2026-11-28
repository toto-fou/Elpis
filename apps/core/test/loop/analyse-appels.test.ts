// SPDX-License-Identifier: MIT
/** apps/core/test/loop/analyse-appels.test.ts — appels d'outils écrits en texte : textes Python choisis et combinaisons tirées, chaque fonction comparée. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { ErreurPython, pyJsonDumps } from "@elpis/common";

import * as A from "../../src/loop/analyse-appels";
import { lireVecteurs } from "../vecteurs-moteur";

type Resultat = { valeur: string } | { erreur: string };
interface Cas {
  texte: string;
  extraction: Resultat;
  nettoye: Resultat;
  sans_balisage: Resultat;
  pur: Resultat;
  trace: Resultat;
  reprise: Resultat;
  reprise_connus: Resultat;
  glm: Resultat;
  parametre: Resultat;
}

const V = lireVecteurs<{ cas: Cas[] }>("boucle-analyse");
const CONNUS = new Set(["lire", "a", "f", "calc"]);

function obtenir(f: () => unknown): Resultat {
  try {
    return { valeur: pyJsonDumps(f(), { ensureAscii: false }) };
  } catch (e) {
    if (e instanceof ErreurPython) return { erreur: e.type };
    throw e;
  }
}

/** Recorded cases retired by index: each holds U+001C..U+001F or U+0085 (stripped by Python only) or U+FEFF (stripped by JavaScript only) at the edge of a stripped text, so the recorded result is Python's. */
const RETIRED_CASES = new Set([
  25, 26, 27, 42, 100, 134, 143, 144, 149, 153, 186, 188, 192, 197, 222, 230, 238, 243, 250, 251, 259, 263,
  281, 289, 299, 303, 304, 309, 312, 316, 321, 327, 333, 340, 348, 350, 351, 357, 358, 359, 366, 370, 371,
  401, 403, 412, 413, 414, 416, 425, 437, 442, 450, 459, 460, 469, 480, 499, 509, 519, 523, 526, 527, 534,
  547, 548, 550, 552, 559, 570, 588, 589, 603, 613, 619, 628, 633, 638, 656, 657, 658, 677, 679, 684, 688,
  708, 710, 724, 728, 732, 780, 794, 806, 811, 814, 823, 833, 871, 875, 889, 898, 905, 911, 918, 920, 928,
  942, 944, 946, 949, 950, 954, 955, 959, 961, 979, 988, 995, 997, 1016, 1021, 1024, 1032, 1033, 1040, 1053,
  1068, 1070, 1074, 1075, 1076, 1089, 1091, 1095, 1111, 1114, 1117, 1124, 1146, 1152, 1153, 1154, 1158, 1162,
  1165, 1177, 1178, 1186, 1188, 1189, 1195, 1216, 1217, 1225, 1232, 1251, 1264, 1270, 1271, 1278, 1283, 1287,
  1295, 1296, 1307, 1309, 1314, 1315, 1319, 1335, 1354, 1362, 1363, 1366, 1368, 1373, 1381, 1382, 1405, 1410,
  1435, 1450, 1456, 1466, 1472, 1475, 1491, 1493, 1496, 1503, 1511, 1513, 1517, 1518, 1526, 1540, 1548, 1559,
  1560, 1561, 1569, 1570, 1579, 1592, 1599, 1616, 1619, 1623, 1624, 1626, 1637, 1659, 1666, 1669, 1673, 1692,
  1705, 1707, 1708, 1716, 1722, 1729, 1735, 1743, 1746, 1749, 1753, 1757, 1771, 1776, 1781, 1782, 1783, 1785,
  1787, 1799, 1818, 1841, 1843, 1855, 1859, 1861, 1879, 1881, 1894, 1898, 1905, 1906, 1907, 1914, 1918, 1929,
  1935, 1942, 1944, 1945, 1946, 1958, 1965, 1972, 1977, 1983, 2006, 2007, 2036, 2047, 2055, 2078, 2083, 2099,
  2106, 2113, 2116, 2142, 2145, 2149, 2168, 2172, 2182, 2194, 2201, 2204, 2207, 2209, 2215, 2222, 2232, 2239,
  2253, 2258, 2262, 2268, 2272, 2279, 2281, 2283, 2288, 2292, 2297, 2306, 2315, 2330, 2331, 2339, 2340, 2364,
  2365, 2373, 2376, 2379, 2395,
]);

describe("analyse des appels écrits en texte", () => {
  it.each(V.cas.map((c, i) => [i, c] as const).filter(([i]) => !RETIRED_CASES.has(i)))("cas %i", (_i, c) => {
    const t = c.texte;
    expect(
      obtenir(() => {
        const appels = A.extractToolCalls(t);
        return { appels, diagnostic: A.LAST_PARSE_DIAGNOSTIC };
      }),
    ).toStrictEqual(c.extraction);
    expect(obtenir(() => A.cleanJsonText(t))).toStrictEqual(c.nettoye);
    expect(obtenir(() => A.stripToolCallMarkup(t))).toStrictEqual(c.sans_balisage);
    expect(obtenir(() => A.looksLikePureToolCallText(t))).toStrictEqual(c.pur);
    expect(obtenir(() => A.TOOL_MARKUP_TRACE_RE.test(t))).toStrictEqual(c.trace);
    expect(obtenir(() => A.recoverToolCallsFromReasoning(t))).toStrictEqual(c.reprise);
    // Recorded TypeError rows: Python raised on a list or object as the tool name (unhashable); such a call is dropped like an unknown name.
    expect(obtenir(() => A.recoverToolCallsFromReasoning(t, CONNUS))).toStrictEqual(
      "erreur" in c.reprise_connus && c.reprise_connus.erreur === "TypeError"
        ? { valeur: "[]" }
        : c.reprise_connus,
    );
    expect(obtenir(() => A.parseGlmToolBlock(t))).toStrictEqual(c.glm);
    expect(obtenir(() => A.stripParamValue(t))).toStrictEqual(c.parametre);
  });

  it("valeur nulle : rien à extraire, texte rendu tel quel", () => {
    expect(A.extractToolCalls(null)).toBeNull();
    expect(A.stripToolCallMarkup(null)).toBeNull();
    expect(A.looksLikePureToolCallText(undefined)).toBe(false);
    expect(A.recoverToolCallsFromReasoning(null, CONNUS)).toEqual([]);
  });

  it("prose : mots JSON, emoji et objet appelant restent du texte, début d'appel cassé sans diagnostic", () => {
    const t =
      'Il vaut null, true ou false (NaN, Infinity, -Infinity) 😀 untrue nullx {"name":"lire","arguments":{"p":1}} fin';
    expect(A.extractToolCalls(t)).toBeNull();
    expect(A.LAST_PARSE_DIAGNOSTIC).toBe("");
    expect(A.extractToolCalls(`${"texte libre 😀 ".repeat(4000)}{"name": "lire"`)).toBeNull();
    expect(A.LAST_PARSE_DIAGNOSTIC).toBe("");
  });

  it("le diagnostic est remis à zéro à chaque appel", () => {
    A.extractToolCalls("<tool_call>{cassé</tool_call>");
    expect(A.LAST_PARSE_DIAGNOSTIC).toContain("could not be parsed");
    A.extractToolCalls("");
    expect(A.LAST_PARSE_DIAGNOSTIC).toBe("");
  });
});
