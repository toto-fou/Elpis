// SPDX-License-Identifier: MIT
/** apps/core/test/loop/texte-direct.test.ts — émission directe : suites de jetons rejouées (événements et état), queue nettoyée, portail. */
import "../moteur-environnement";

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { estErreurAnnulation } from "@elpis/common";

import { stripToolCallMarkup } from "../../src/loop/analyse-appels";
import { emit } from "../../src/loop/evenements";
import {
  LIVE_HOLDBACK_CHARS,
  LIVE_MARKUP_SUSPECT_RE,
  LiveText,
  liveStreamRest,
  partEmettable,
} from "../../src/loop/texte-direct";

type Op = ["jeton", string] | ["flush"] | ["prefixer", string] | ["purger"] | ["reste", string, boolean];
interface Suite {
  ops: Op[];
  evenements: Record<string, unknown>[];
  etat: { parts: string[]; n: number; pend: string; gated: boolean };
}

const V = JSON.parse(readFileSync(new URL("../vecteurs/boucle-texte.json", import.meta.url), "utf-8")) as {
  suites: Suite[];
  restes: [string, string, number, string | null][];
  suspects: [string, number | null][];
};

/** Texte affiché par le client une fois les événements appliqués. */
function visible(evenements: Record<string, unknown>[]): string {
  let t = "";
  for (const e of evenements)
    if (e["type"] === "content_token") t += String(e["text"]);
    else if (e["type"] === "content_replace") t = String(e["text"]);
  return t;
}

/** Émet les jetons un à un et rend les textes partis après chacun. */
async function emis(jetons: string[]): Promise<[LiveText, string[]]> {
  const textes: string[] = [];
  const live = new LiveText((e) => {
    textes.push(String(e["text"]));
  });
  for (const j of jetons) await live.onToken(j);
  return [live, textes];
}

describe("émission directe du contenu", () => {
  it.each(V.suites.map((s, i) => [i, s] as const))("suite %i", async (_i, s) => {
    const evenements: Record<string, unknown>[] = [];
    const live = new LiveText((e) => {
      evenements.push({ ...e });
    });
    for (const op of s.ops) {
      if (op[0] === "jeton") await live.onToken(op[1]);
      else if (op[0] === "flush") await live.flush();
      else if (op[0] === "prefixer") live.prefixerDejaEmis(op[1]);
      else if (op[0] === "purger") live.purger();
      else await live.emitRest(op[1], { replaceOnDivergence: op[2] });
    }
    expect(evenements).toStrictEqual(s.evenements);
    expect({ parts: live.parts, n: live.n, pend: live.pend, gated: live.gated }).toStrictEqual(s.etat);
  });

  it("premier mot émis sans attendre la fenêtre, blancs finaux retenus", async () => {
    const [live, textes] = await emis(["Bonjour", " ", "à", " tous."]);
    expect(textes).toStrictEqual(["Bonjour", " à", " tous."]);
    expect([live.n, live.pend, live.prudent]).toStrictEqual([15, "", false]);
    const [, blancs] = await emis(["\n\n", "Oui", ".\n"]);
    expect(blancs).toStrictEqual(["\n\nOui", "."]);
  });

  it("début possible de balisage retenu, puis portail ou libération au-delà de la fenêtre", async () => {
    const [porte, avant] = await emis(["Je lis le fichier ", "<", "tool_call>"]);
    expect([avant, porte.gated, porte.n]).toStrictEqual([["Je lis le fichier", " "], true, 18]);
    const [libre, textes] = await emis([
      "Si a ",
      "<",
      " b alors c.",
      " ".repeat(10),
      "x".repeat(LIVE_HOLDBACK_CHARS),
    ]);
    expect(textes).toStrictEqual([
      "Si a",
      " < b alors c." + " ".repeat(10) + "x".repeat(LIVE_HOLDBACK_CHARS),
    ]);
    expect([libre.gated, libre.pend]).toStrictEqual([false, ""]);
  });

  it("contenu commençant par une clôture, un JSON ou une balise : fenêtre fixe", async () => {
    for (const debut of ["```json\n", "[", "{", "<"]) {
      const [live, textes] = await emis(["  ", debut, "x".repeat(LIVE_HOLDBACK_CHARS)]);
      expect(live.prudent).toBe(true);
      expect(textes).toStrictEqual(["  " + debut]);
      expect(live.pend.length).toBe(LIVE_HOLDBACK_CHARS);
    }
  });

  it("appel JSON en texte que le portail ne voit pas (`name` après `arguments`) : fenêtre fixe dès l'accolade", async () => {
    const appel = '{"arguments": {"q": "un texte assez long pour sortir de la fenêtre"}, "name": "search"}';
    const contenu = "Je cherche. " + appel;
    const [live, textes] = await emis(contenu.match(/[\s\S]{1,4}/gu) ?? []);
    expect([live.gated, live.prudent]).toStrictEqual([false, true]);
    expect(textes.join("")).toBe(contenu.slice(0, contenu.length - LIVE_HOLDBACK_CHARS));
  });

  it("demi-paire haute retenue jusqu'à la sienne : emoji entier, queue recollée sans perte", async () => {
    const evenements: Record<string, unknown>[] = [];
    const live = new LiveText((e) => {
      evenements.push({ ...e });
    });
    for (const j of ["Voici \uD83D", "\uDE00 la suite", " {x}"]) await live.onToken(j);
    await live.emitRest("Voici 😀 la suite {x}", { replaceOnDivergence: true });
    expect(evenements.map((e) => e["text"])).toStrictEqual(["Voici ", "😀 la suite", " {x}"]);
    expect(visible(evenements)).toBe("Voici 😀 la suite {x}");
  });

  it("part émettable : premier `<` ou `{` de la fenêtre, blancs qui le précèdent, blancs finaux", () => {
    expect(partEmettable("abc", false)).toBe(3);
    expect(partEmettable("abc  \n", false)).toBe(3);
    expect(partEmettable("abc { x", false)).toBe(3);
    expect(partEmettable("😀 a < b { c", false)).toBe(4);
    const long = "{" + "y".repeat(LIVE_HOLDBACK_CHARS);
    expect(partEmettable(long, false)).toBe(long.length);
    expect(partEmettable(long, true)).toBe(1);
    expect(partEmettable("ab \uD83D", false)).toBe(3);
  });

  it("queue restante (offsets en unités UTF-16, blanc de tête)", () => {
    for (const [clean, raw, n, attendu] of V.restes) expect(liveStreamRest(clean, raw, n)).toBe(attendu);
  });

  it("a BOM at the head: the final text starts where the live text started, nothing emitted twice", async () => {
    const evenements: Record<string, unknown>[] = [];
    const live = new LiveText((e) => {
      evenements.push({ ...e });
    });
    for (const j of ["\uFEFF ", "<|im_end|> ok"]) await live.onToken(j);
    const final = stripToolCallMarkup(live.parts.join(""));
    await live.emitRest(final, { replaceOnDivergence: true });
    expect(visible(evenements).trimStart()).toBe(final);
  });

  it("a BOM after the last word is a trailing blank: held back, no replacement at the end", async () => {
    const evenements: Record<string, unknown>[] = [];
    const live = new LiveText((e) => {
      evenements.push({ ...e });
    });
    for (const j of ["Bonjour", " \uFEFF"]) await live.onToken(j);
    await live.emitRest("Bonjour", { replaceOnDivergence: true });
    expect(evenements.map((e) => e["type"])).not.toContain("content_replace");
    expect(visible(evenements)).toBe("Bonjour");
  });

  it("astral text: offsets count UTF-16 units, so the live prefix is exactly a prefix of the final text", async () => {
    const [live] = await emis(["😀 a", "😀 b"]);
    await live.flush();
    expect(live.n).toBe("😀 a😀 b".length);
    expect(liveStreamRest("😀 a😀 b fin", live.parts.join(""), live.n)).toBe(" fin");
    expect(liveStreamRest("autre", live.parts.join(""), live.n)).toBeNull();
    const lead = "  😀x";
    expect(liveStreamRest("😀x fin", lead, lead.length)).toBe(" fin");
  });

  it("portail : début de la trace de balisage", () => {
    for (const [t, attendu] of V.suspects)
      expect(LIVE_MARKUP_SUSPECT_RE.exec(t)?.index ?? null).toBe(attendu);
  });

  it("émission : panne du consommateur tue, annulation propagée", async () => {
    await emit(
      () => {
        throw new Error("consommateur en panne");
      },
      { type: "info" },
    );
    await expect(
      emit(
        () => {
          throw new DOMException("arrêt", "AbortError");
        },
        { type: "info" },
      ),
    ).rejects.toSatisfy(estErreurAnnulation);
    await emit(null, { type: "info" });
  });
});
