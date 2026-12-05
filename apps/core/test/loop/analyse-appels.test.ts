// SPDX-License-Identifier: MIT
/** apps/core/test/loop/analyse-appels.test.ts — appels d'outils écrits en texte : textes Python choisis et combinaisons tirées, chaque fonction comparée. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { parseJsonLongInts, parseStoredJson, stringifyExactInts } from "@elpis/common";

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

/** JSON text read like an engine reply (an integer beyond 2^53 as a bigint, a bare NaN or Infinity as null), or the text itself when it is no JSON. */
function readValue(s: string): unknown {
  try {
    return parseStoredJson(s, parseJsonLongInts);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return s;
  }
}

/** A value whose `arguments` texts are read as values: the spelling of an arguments text (spaces, `1.0`) is compared on what it holds. */
function argumentsLus(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(argumentsLus);
  if (typeof v !== "object" || v === null) return v;
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) => [
      k,
      k === "arguments" && typeof x === "string" ? asJson(readValue(x)) : argumentsLus(x),
    ]),
  );
}

/** A value as JSON carries it (what the arguments text stores and a tool receives): Infinity is null, -0 is 0, an integer beyond 2^53 keeps its digits. */
function asJson(v: unknown): unknown {
  return v === undefined ? v : parseJsonLongInts(stringifyExactInts(v));
}

/** What a function returns, for the comparison with a recorded row read by `attendu`. */
function obtenir(f: () => unknown): unknown {
  return { valeur: argumentsLus(asJson(f())) };
}

/** A recorded row read natively (M1): Python's JSON text parsed like an engine reply, so `1.0` is 1, NaN and Infinity are null, an integer above 2^53 keeps its digits, and arguments texts compare on values. */
function attendu(r: Resultat): unknown {
  return "valeur" in r ? { valeur: argumentsLus(asJson(readValue(r.valeur))) } : r;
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

/** Recorded cases retired by index: a tag spelled with U+0130 or U+0131 (İ, ı) matched `i` under Python's IGNORECASE; JavaScript's case-insensitive matching does not, so that tag stays text. */
const RETIRED_DOTTED_I = new Set([
  111, 155, 182, 209, 216, 219, 225, 229, 244, 257, 258, 269, 273, 295, 305, 337, 343, 345, 346, 353, 356,
  380, 381, 388, 399, 415, 420, 481, 489, 512, 533, 539, 582, 597, 600, 607, 608, 627, 644, 669, 672, 678,
  717, 718, 726, 735, 743, 760, 776, 785, 822, 888, 924, 932, 935, 958, 971, 978, 992, 1022, 1035, 1082, 1116,
  1213, 1230, 1231, 1236, 1246, 1272, 1299, 1300, 1327, 1369, 1377, 1396, 1438, 1449, 1455, 1462, 1467, 1483,
  1509, 1538, 1545, 1572, 1585, 1588, 1594, 1602, 1627, 1662, 1683, 1724, 1744, 1758, 1780, 1797, 1808, 1812,
  1860, 1866, 1883, 1893, 1913, 1916, 1919, 1920, 1928, 1943, 1964, 1975, 1978, 1986, 1990, 1991, 2012, 2025,
  2026, 2030, 2040, 2050, 2056, 2088, 2107, 2117, 2120, 2123, 2130, 2140, 2155, 2160, 2167, 2170, 2179, 2216,
  2304, 2311, 2346, 2348, 2382, 2392,
]);

/** Recorded cases retired by index: VT, FF, U+001C..U+001E, U+0085, U+2028 or U+2029 ended the name line of a GLM block for Python's splitlines(); only CR, LF and CRLF end a line. */
const RETIRED_BREAKS = new Set([162, 566, 779, 930, 1103, 1448, 1512, 1801, 1896]);

/** Recorded cases retired by index: a GLM value that is an integer of more than 4300 digits stayed text under Python's integer limit; it cannot be read exactly here, so the call's arguments are refused. */
const RETIRED_DIGITS = new Set([41, 94]);

/** Recorded cases retired by index: U+001C..U+001F between the JSON objects of a reply were white space for Python's `\s`; they are separators, so the reply is text. */
const RETIRED_SEPARATORS = new Set([1604]);

const KEPT = V.cas
  .map((c, i) => [i, c] as const)
  .filter(
    ([i]) =>
      ![RETIRED_CASES, RETIRED_DOTTED_I, RETIRED_BREAKS, RETIRED_DIGITS, RETIRED_SEPARATORS].some((s) =>
        s.has(i),
      ),
  );

describe("analyse des appels écrits en texte", () => {
  it.each(KEPT)("cas %i", (_i, c) => {
    const t = c.texte;
    expect(
      obtenir(() => {
        const appels = extractToolCalls(t);
        return { appels, diagnostic: LAST_PARSE_DIAGNOSTIC };
      }),
    ).toStrictEqual(attendu(c.extraction));
    expect(obtenir(() => cleanJsonText(t))).toStrictEqual(attendu(c.nettoye));
    expect(obtenir(() => stripToolCallMarkup(t))).toStrictEqual(attendu(c.sans_balisage));
    expect(obtenir(() => looksLikePureToolCallText(t))).toStrictEqual(attendu(c.pur));
    expect(obtenir(() => TOOL_MARKUP_TRACE_RE.test(t))).toStrictEqual(attendu(c.trace));
    expect(obtenir(() => recoverToolCallsFromReasoning(t))).toStrictEqual(attendu(c.reprise));
    // Recorded TypeError rows: Python raised on a list or object as the tool name (unhashable); such a call is dropped like an unknown name.
    expect(obtenir(() => recoverToolCallsFromReasoning(t, CONNUS))).toStrictEqual(
      "erreur" in c.reprise_connus && c.reprise_connus.erreur === "TypeError"
        ? { valeur: [] }
        : attendu(c.reprise_connus),
    );
    expect(obtenir(() => parseGlmToolBlock(t))).toStrictEqual(attendu(c.glm));
    expect(obtenir(() => stripParamValue(t))).toStrictEqual(attendu(c.parametre));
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
