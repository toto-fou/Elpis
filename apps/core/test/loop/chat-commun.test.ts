// SPDX-License-Identifier: MIT
/** apps/core/test/loop/chat-commun.test.ts — aides reprises du chemin classique : raisonnement dans le texte, system unique, refus 4xx. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import {
  coalesceSystemMessages,
  extractThinking,
  http4xx,
  splitOrphanThinkClose,
} from "../../src/loop/chat-commun";
import { HTTPStatusError, ReponseHttp } from "../../src/llm/client-http";
import { providerHttpError } from "../../src/llm/reprises";
import { lireVecteurs } from "../vecteurs-moteur";

const V = lireVecteurs<{
  extraction: [string, [string, string], [string, string], [string, string] | null][];
  fusion: [unknown[], unknown[], boolean][];
}>("boucle-chat-commun");

/** Recorded extractions retired by index: a think tag spelled with U+0130 or U+0131. */
const RETIRED_DOTTED_I = new Set([
  12, 14, 26, 27, 37, 39, 43, 46, 47, 51, 55, 56, 62, 64, 73, 75, 77, 82, 95, 100, 101, 137, 139, 143, 144,
  150, 160, 161, 165, 172, 173, 176, 177, 185, 196, 201, 209, 213, 214, 216, 219, 220, 225, 227, 232, 242,
  260, 266, 272, 290, 291, 295, 298, 300, 302, 304, 309, 315, 316, 319, 320, 324, 326, 328, 330, 336, 342,
  345, 346, 350, 352, 359, 364, 365, 374, 385, 393, 396, 410, 418, 419, 421, 434, 436, 443, 447, 448, 452,
  454, 459, 463, 466, 467, 471, 473, 476, 482, 485, 508, 509, 513, 524, 526, 528, 533, 534, 538, 539, 547,
  548, 552, 563, 565, 580, 583, 590, 601, 602, 604, 606, 607, 619, 621, 622, 623, 631, 647, 653, 654, 657,
  660, 664, 670, 683, 686, 689, 690, 691, 701, 712, 713, 714, 716, 719, 724, 726, 732, 733, 734, 740, 741,
  742, 743, 745, 754, 755, 756, 759, 762, 765, 768, 769, 772, 777, 783, 785, 801, 809, 812, 817, 820, 827,
  833, 834, 847, 848, 856, 859, 860, 863, 865, 870, 875, 879, 906, 908, 911, 912, 914, 915, 922, 929, 932,
  935, 937, 943, 956, 957, 958, 963, 969, 971, 973, 975, 981, 983, 986, 992, 993, 1003, 1006, 1009, 1015,
  1019, 1023, 1024, 1026, 1031, 1040, 1050, 1051, 1052, 1054, 1059, 1067, 1068, 1081, 1086, 1090, 1092, 1094,
  1096, 1099, 1107, 1111, 1112, 1119, 1120, 1138, 1140, 1145, 1147, 1154, 1165, 1168, 1180, 1181, 1182, 1186,
  1189, 1190, 1191, 1200, 1201, 1204, 1205, 1208, 1210, 1213, 1223, 1225, 1231, 1234, 1239, 1247, 1251, 1256,
]);

describe("aides reprises du chemin classique", () => {
  it("raisonnement dans le texte (avec et sans troncature), fermante orpheline", () => {
    // Retired case 671: the recorded thinking-prefix threshold (20) counts code points, UTF-16 units now (covered by the astral test below).
    // Retired: a think tag spelled with U+0130 or U+0131 (İ, ı) matched under Python's IGNORECASE; JavaScript's case-insensitive matching does not, so that tag stays text.
    for (const [i, [t, normal, tronque, orpheline]] of V.extraction.entries()) {
      if (i === 671 || RETIRED_DOTTED_I.has(i)) continue;
      expect(extractThinking(t), t).toStrictEqual(normal);
      expect(extractThinking(t, { truncated: true }), t).toStrictEqual(tronque);
      expect(splitOrphanThinkClose(t), t).toStrictEqual(orpheline);
    }
  });

  it("astral text: the thinking-prefix threshold counts UTF-16 units", () => {
    expect(extractThinking("😀Voici la réponse : <think>y")).toStrictEqual(["y", "😀Voici la réponse :"]);
  });

  it("un seul system en tête ; liste conforme rendue telle quelle", () => {
    // Retired: a content that is neither text nor a list of parts (a number, an object).
    const isText = (m: unknown): boolean =>
      typeof m !== "object" ||
      m === null ||
      !("content" in m) ||
      typeof m.content === "string" ||
      Array.isArray(m.content);
    for (const [liste, attendu, inchangee] of V.fusion.filter(([l]) => l.every(isText))) {
      const sortie = coalesceSystemMessages(liste);
      expect(sortie).toStrictEqual(attendu);
      expect(sortie === liste).toBe(inchangee);
    }
  });

  it("refus 4xx définitif", () => {
    const refus = (code: number): HTTPStatusError =>
      new HTTPStatusError(`HTTP ${code}`, {
        request: { method: "POST", url: "http://m/v1/chat/completions" },
        response: new ReponseHttp({
          statusCode: code,
          request: { method: "POST", url: "http://m/v1/chat/completions" },
        }),
      });
    expect([400, 404, 499].map((c) => http4xx(refus(c)))).toEqual([true, true, true]);
    expect([408, 429, 500, 399].map((c) => http4xx(refus(c)))).toEqual([false, false, false, false]);
    expect(http4xx(providerHttpError(400, "refus dans le flux"))).toBe(false);
    expect(http4xx(new Error("x"))).toBe(false);
  });
});
