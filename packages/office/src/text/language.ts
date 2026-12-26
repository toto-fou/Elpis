// SPDX-License-Identifier: MIT
/** packages/office/src/text/language.ts — language of a file: given, else detected in its text; the labels the engine writes and the numbers in that language. */
import { fold } from "../input/fields";
import type { Notes } from "../input/fields";

export type Language = string;

/** The languages that are told apart: the names each is given, its most common words and those that head tables, the letters it has beside the plain ones. */
const LANGUAGES: Readonly<Record<Language, { names: string; words: string; letters?: RegExp }>> = {
  "fr-FR": {
    names: "fr francais french",
    words:
      "le la les des du de et est une un pour dans avec sur au aux que qui pas ce cette ces sont nous vous par plus leur été être mais comme ou oui non nom mois année ville montant prix quantité",
    letters: /[éèêëàâçùûôîïœ]/u,
  },
  "en-US": {
    names: "en anglais english",
    words:
      "the and of to in is are for with on that this by as be it an from at or was were will can has have not which their yes name month year city amount price quantity",
  },
  "de-DE": {
    names: "de allemand german deutsch",
    words:
      "der die das und ist nicht mit für auf ein eine den dem zu von sich des im auch wird sind oder bei nach ja nein monat jahr stadt betrag preis menge",
    letters: /[äöüß]/u,
  },
  "es-ES": {
    names: "es espagnol spanish espanol",
    words:
      "el los las del y es una para con por que en se como más pero sus al está son fue ser sí nombre mes año ciudad importe precio cantidad",
    letters: /[áéíóúñ]/u,
  },
  "it-IT": {
    names: "it italien italian italiano",
    words:
      "il gli della dei delle e è una per con che non sono nel alla del come più anche questo essere sì nome mese anno città importo prezzo quantità",
    letters: /[àèéìòù]/u,
  },
};
/** The languages of each word of these lists. */
function languagesBy(list: "names" | "words"): ReadonlyMap<string, readonly Language[]> {
  const found = new Map<string, Language[]>();
  for (const [language, lists] of Object.entries(LANGUAGES))
    for (const word of lists[list].split(" ")) found.set(word, [...(found.get(word) ?? []), language]);
  return found;
}
const NAMED = languagesBy("names");
const SAID = languagesBy("words");

/** The words the engine writes in a file, in each language. */
const LABELS = {
  contents: { fr: "Sommaire", en: "Contents", de: "Inhalt", es: "Índice", it: "Sommario" },
  table: { fr: "Tableau", en: "Table", de: "Tabelle", es: "Tabla", it: "Tabella" },
  figure: { fr: "Figure", en: "Figure", de: "Abbildung", es: "Figura", it: "Figura" },
  page: { fr: "Page", en: "Page", de: "Seite", es: "Página", it: "Pagina" },
  of: { fr: "sur", en: "of", de: "von", es: "de", it: "di" },
  agenda: { fr: "Sommaire", en: "Agenda", de: "Agenda", es: "Agenda", it: "Agenda" },
  closing: { fr: "Merci", en: "Thank you", de: "Vielen Dank", es: "Gracias", it: "Grazie" },
  total: { fr: "Total", en: "Total", de: "Summe", es: "Total", it: "Totale" },
  target: { fr: "Objectif", en: "Target", de: "Ziel", es: "Objetivo", it: "Obiettivo" },
  missing: {
    fr: "Image manquante",
    en: "Missing picture",
    de: "Bild fehlt",
    es: "Falta la imagen",
    it: "Immagine mancante",
  },
  in: { fr: "En", en: "In", de: "In", es: "En", it: "In" },
  note: { fr: "Remarque", en: "Note", de: "Hinweis", es: "Nota", it: "Nota" },
  tip: { fr: "Conseil", en: "Tip", de: "Tipp", es: "Consejo", it: "Suggerimento" },
  important: { fr: "Important", en: "Important", de: "Wichtig", es: "Importante", it: "Importante" },
  warning: { fr: "Attention", en: "Warning", de: "Warnung", es: "Advertencia", it: "Avviso" },
  caution: { fr: "Mise en garde", en: "Caution", de: "Vorsicht", es: "Precaución", it: "Attenzione" },
};
type Labels = Readonly<Record<keyof typeof LABELS, string>>;

/** "fr" for "fr-FR". */
export const codeOf = (language: Language): string => language.slice(0, 2).toLowerCase();

/** The words the engine writes in a file of this language; English for one it does not know. */
export function labels(language: Language): Labels {
  const code = codeOf(language);
  const own = Object.entries(LABELS).map(([name, said]) => [
    name,
    Object.hasOwn(said, code) ? said[code as keyof typeof said] : said.en,
  ]);
  return Object.fromEntries(own) as Labels;
}

/** "fr", "French", "fr_fr" → "fr-FR"; null when not understood. */
function readLanguage(value: unknown): Language | null {
  const raw = (typeof value === "string" ? value : "").trim().replace("_", "-");
  if (/^[a-z]{2}-[a-z]{2}$/iu.test(raw)) return `${codeOf(raw)}-${raw.slice(3).toUpperCase()}`;
  return NAMED.get(fold(raw))?.[0] ?? null;
}

function* strings(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (value !== null && typeof value === "object")
    for (const v of Object.values(value)) yield* strings(v);
}

/** Characters read to know a language: the next ones would say the same. */
const SAMPLE = 20_000;

/** The likeliest language by its words and its letters, the first of the list when several are; null without a clue. */
export function detectLanguage(...values: unknown[]): Language | null {
  let text = "";
  for (const part of strings(values)) {
    text += `${part.slice(0, SAMPLE)}\n`;
    if (text.length > SAMPLE) break;
  }
  const words = text.match(/\p{L}{2,}/gu) ?? [];
  // The accents of a name tell nothing, unless there is no other clue.
  for (const isAny of [false, true]) {
    const scores = Object.entries(LANGUAGES).map(([code, { letters }]) => {
      const isClue = (word: string): boolean =>
        (isAny || /^\p{Ll}/u.test(word)) && letters?.test(word.toLowerCase()) === true;
      const clues = words.map(
        (word) => Number(SAID.get(word.toLowerCase())?.includes(code) ?? false) + Number(isClue(word)),
      );
      return [code, clues.reduce((sum, n) => sum + n, 0)] as const;
    });
    const [best, score] = scores.reduce((a, b) => (b[1] > a[1] ? b : a));
    if (score > 0) return best;
  }
  return null;
}

/** The language given, else the one detected in the content, else English: told when it could have been given. */
export function chooseLanguage(given: unknown, notes: Notes, ...content: unknown[]): Language {
  const read = readLanguage(given);
  if (read !== null) return read;
  const clear = detectLanguage(...content);
  const detected = clear ?? "en-US";
  if (clear === null && given === undefined)
    notes.fix("no word tells the language: English is used; give lang for another, e.g. 'fr-FR'");
  if (given) notes.fix(`lang '${String(given)}' not understood: ${detected}, detected from the text`);
  return detected;
}
