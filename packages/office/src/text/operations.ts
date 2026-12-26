// SPDX-License-Identifier: MIT
/** packages/office/src/text/operations.ts — the changes that are the same in the three formats: a text replaced everywhere, fields filled, the properties of the file. */
import type { Context } from "../input/context";
import { flag, isEmpty, isFields, plainText } from "../input/fields";
import type { Fields, Notes } from "../input/fields";
import { operationOn } from "../input/operations";
import type { Asked } from "../input/operations";
import type { OfficePackage } from "../ooxml/package";
import { writeProperties } from "../ooxml/properties";
import { expand, filler, readPattern, replaceAcross, searchPatterns } from "./replace";
import type { Change } from "./replace";

/** A file whose texts can all be rewritten. */
export interface Rewritable {
  readonly file: OfficePackage;
  readonly notes: Notes;
  readonly context: Pick<Context, "now">;
  /** What a change of text does not reach, and how to change it. */
  readonly beyond?: string;
  /** Applies a change to every text; returns how many places it changed. */
  rewrite(change: Change): number | Promise<number>;
}

const FILLED = { op: "fill", values: { client: "ACME" } };

const replace = operationOn<Rewritable>()({
  names: ["replace_text", "substitute", "remplacer", "find_replace", "search_replace", "find_and_replace"],
  fields: {
    find: ["search", "old", "from", "pattern", "text", "chercher", "old_text"],
    replace: ["replacement", "new", "with", "to", "by", "value", "new_text"],
    match_case: ["case_sensitive", "case"],
    regex: ["is_regex", "use_regex"],
  },
  signs: ["find", "search", "old", "old_text"],
  run: async (target, asked) => {
    const { fields, where } = asked;
    const find = plainText(asked.required("find", { op: "replace", find: "2025", replace: "2026" }));
    const by = asked.text("replace");
    const isRegex = flag(fields["regex"]);
    const exactly = flag(fields["match_case"], isRegex);
    const patterns = isRegex ? [readPattern(find, !exactly, where)] : searchPatterns(find);
    const isOpen = isEmpty(fields["match_case"]) && !isRegex;
    const wanted = isOpen ? patterns : [patterns.at(exactly ? 0 : -1) ?? /$^/u];
    const alike = patterns.at(-1);
    let [count, left] = [0, 0];
    for (const pattern of wanted)
      if (count === 0) {
        left = 0;
        count = await target.rewrite((pieces) => {
          const text = pieces.map((piece) => piece.text).join("");
          const done = replaceAcross(pieces, pattern, (match) => (isRegex ? expand(match, by) : by));
          if (isOpen && alike) left += [...text.matchAll(alike)].filter(([m]) => m).length - done;
          return done;
        });
      }
    if (count === 0)
      throw asked.refuse(`'${find}' is nowhere in the file`, {
        code: "not_found",
        fix: `take the text as the file is read${target.beyond ? `; ${target.beyond}` : ""}`,
      });
    if (left > 0)
      target.notes.warn(
        `${where}: ${left} place(s) left with another case, quote or space: match_case=false changes them too`,
      );
    return `'${find}' replaced ${count} time(s)`;
  },
});

/** The values of the fields to fill. */
export function valuesIn(asked: Asked<"values">): Fields {
  const values = asked.required("values", FILLED);
  if (!isFields(values)) throw asked.refuse("'values' must be an object {field: value}", { example: FILLED });
  const nested = Object.keys(values).find((name) => [values[name]].flat().some(isFields));
  if (nested !== undefined)
    throw asked.refuse(`the value of '${nested}' is an object, not a text`, { example: FILLED });
  return values;
}

/** Fills the fields of a file; `done` are those that were filled another way. */
export async function fillFields(
  target: Rewritable,
  asked: Asked<"values">,
  done: ReadonlySet<string> = new Set(),
  values = valuesIn(asked),
): Promise<string> {
  const used = new Set(done);
  const count = done.size + (await target.rewrite(filler(values, used)));
  const absent = Object.keys(values).filter((name) => !used.has(name));
  if (count === 0)
    throw asked.refuse(`the file has no field ${absent.map((name) => `{{${name}}}`).join(", ")}`, {
      code: "not_found",
      fix: "read the file to see its fields, written {{name}}, <<name>> or [Name]",
    });
  if (absent.length > 0) target.notes.warn(`${asked.where}: no field named ${absent.join(", ")}`);
  return `${count} field(s) filled`;
}

const fill = operationOn<Rewritable>()({
  names: ["fill_fields", "fill_placeholders", "merge", "remplir", "fields", "variables"],
  fields: { values: ["fields", "data", "valeurs", "placeholders", "variables", "context", "mapping"] },
  signs: ["values", "placeholders", "mapping"],
  run: (target, asked) => fillFields(target, asked),
});

const PROPERTIES = ["title", "author", "subject", "keywords"] as const;

const meta = operationOn<Pick<Rewritable, "file" | "context">>()({
  names: ["metadata", "properties", "set_metadata", "proprietes"],
  fields: {
    title: ["titre"],
    author: ["auteur", "creator"],
    subject: ["sujet"],
    keywords: ["mots_cles", "tags"],
  },
  signs: PROPERTIES,
  run: ({ file, context }, asked) => {
    const given = PROPERTIES.filter((name) => asked.has(name));
    if (given.length === 0) throw asked.refuse("give title, author, subject or keywords");
    writeProperties(file, Object.fromEntries(given.map((name) => [name, asked.text(name)])), context.now);
    return `${given.join(", ")} set`;
  },
});

export const textOperations = { replace, fill, meta };
