// SPDX-License-Identifier: MIT
/** packages/skills/src/frontmatter.ts — the light YAML frontmatter of a skill (own parser): dicts as `Map`, decimals as `DecimalJson`, read through strFrontmatter, veriteFrontmatter and frontmatterEnObjet. */
import { DecimalJson, decimalFromText, integerFromText, trimChars, trimStartChars } from "@elpis/common";

/** A value of the frontmatter: a decimal is a `DecimalJson` (a rewrite keeps `1.0`), an inline or nested dict a `Map`, which keeps the order and any key. */
export type ValeurFrontmatter =
  string | number | DecimalJson | boolean | null | string[] | Map<string, ValeurFrontmatter>;
export type Frontmatter = Map<string, ValeurFrontmatter>;

/** A `---` line, white space allowed after the dashes; lines end at `\n`. */
const DELIMITEUR = /(?<=^|\n)---\p{White_Space}*(?=\n|$)/gu;

/** The text of a value: text as written, a decimal as it is written back (`1.0`), any other value as its JSON (a dict as an object). */
export function strFrontmatter(v: unknown): string {
  if (typeof v === "string") return v;
  if (v instanceof DecimalJson) return v.toString();
  return JSON.stringify(frontmatterEnObjet(v)) ?? "";
}

/** Frontmatter as JSON (HTTP reply, storage): a `Map` as an object, a `DecimalJson` as a number. */
export function frontmatterEnObjet(v: unknown): unknown {
  if (v instanceof DecimalJson) return v.valeur;
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, frontmatterEnObjet(x)]));
  return Array.isArray(v) ? v.map(frontmatterEnObjet) : v;
}

/** A value is given unless it is absent, `null`, `false`, zero, the empty text, an empty list or an empty dict. */
export function veriteFrontmatter(v: unknown): boolean {
  if (v === undefined || v === null || v === false || v === 0 || v === "") return false;
  if (v instanceof DecimalJson) return v.valeur !== 0;
  if (Array.isArray(v)) return v.length > 0;
  return v instanceof Map ? v.size > 0 : true;
}

/** Valeur simple : texte, entier, flottant, booléen, nul, liste `[a, b]` ou dict `{a: b}` en ligne. */
export function parseValue(raw: string): ValeurFrontmatter {
  const r = raw.trim();
  if (!r) return "";
  const bas = r.toLowerCase();
  if (bas === "true" || bas === "yes") return true;
  if (bas === "false" || bas === "no") return false;
  if (bas === "null" || bas === "none" || bas === "~") return null;
  if (r.startsWith("[") && r.endsWith("]")) {
    const interieur = r.slice(1, -1).trim();
    if (!interieur) return [];
    return interieur
      .split(",")
      .map((s) => trimChars(s.trim(), "'\""))
      .filter((it) => it !== "");
  }
  if (r.startsWith("{") && r.endsWith("}")) {
    const interieur = r.slice(1, -1).trim();
    const out: Frontmatter = new Map();
    for (const partie of interieur ? interieur.split(",") : []) {
      const i = partie.indexOf(":");
      if (i < 0) continue;
      out.set(trimChars(partie.slice(0, i).trim(), "'\""), parseValue(partie.slice(i + 1)));
    }
    return out;
  }
  if (r.includes(".") || bas.includes("e")) {
    const decimal = decimalFromText(r);
    if (decimal !== undefined) return new DecimalJson(decimal);
  } else {
    const entier = integerFromText(r);
    if (entier !== undefined) return entier;
  }
  if ((r.startsWith('"') && r.endsWith('"')) || (r.startsWith("'") && r.endsWith("'"))) return r.slice(1, -1);
  return r;
}

/** Bloc entre les deux `---` ; une clé à valeur vide suivie de lignes indentées `k: v` devient un dict (un seul niveau). */
export function parseFrontmatterBlock(block: string): Frontmatter {
  const out: Frontmatter = new Map();
  let parentPossible: string | null = null;
  for (const brute of block.split(/\r\n|[\n\r]/u)) {
    const ligne = brute.trimEnd();
    if (!ligne || ligne.trimStart().startsWith("#")) continue;
    if (ligne.startsWith(" ") || ligne.startsWith("\t")) {
      const s = ligne.trim();
      const i = s.indexOf(":");
      const k = i < 0 ? "" : s.slice(0, i).trim();
      if (parentPossible !== null && k) {
        let parent = out.get(parentPossible);
        if (!(parent instanceof Map)) {
          parent = new Map();
          out.set(parentPossible, parent);
        }
        parent.set(k, parseValue(s.slice(i + 1)));
      }
      continue;
    }
    const i = ligne.indexOf(":");
    if (i < 0) continue;
    const cle = ligne.slice(0, i).trim();
    if (!cle) continue;
    const valeur = parseValue(ligne.slice(i + 1));
    out.set(cle, valeur);
    parentPossible = valeur === "" ? cle : null;
  }
  return out;
}

function decouper(contenu: string): string[] {
  const parties: string[] = [];
  let debut = 0;
  DELIMITEUR.lastIndex = 0;
  for (let n = 0; n < 2; n++) {
    const m = DELIMITEUR.exec(contenu);
    if (m === null) break;
    parties.push(contenu.slice(debut, m.index));
    debut = m.index + m[0].length;
  }
  parties.push(contenu.slice(debut));
  return parties;
}

/** Frontmatter et corps ; `[vide, contenu]` sans bloc `---` ouvert et fermé. */
export function splitFrontmatter(content: string): [Frontmatter, string] {
  if (!content.trimStart().startsWith("---")) return [new Map(), content];
  const parties = decouper(content);
  if (parties.length < 3) return [new Map(), content];
  return [parseFrontmatterBlock(parties[1] ?? ""), trimStartChars(parties[2] ?? "", "\n")];
}
