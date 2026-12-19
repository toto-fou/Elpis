// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/templates/syntax.ts — variables of a prompt template ({{name | type:option="…"}}): reading, mistakes with their fix, writing, values filled in by the application. */
import { formatDate } from "../../platform/format";

export type FieldType = "text" | "textarea" | "select";

/** Variable the user fills in. */
export interface TemplateField {
  name: string;
  type: FieldType;
  placeholder: string;
  default: string;
  required: boolean;
  options: string[];
}

// Names that call each automatic variable in a template, French then English: stored data.
const SYSTEM_NAMES = {
  date: ["date", "current_date"],
  time: ["heure", "current_time"],
  datetime: ["date_heure", "current_datetime"],
  weekday: ["jour", "current_weekday"],
  user: ["utilisateur", "user_name", "current_user"],
  clipboard: ["presse_papier", "clipboard"],
  iso: ["iso_datetime"],
} as const satisfies Record<string, readonly string[]>;
export type SystemKey = keyof typeof SYSTEM_NAMES;
export type SystemValues = Record<SystemKey, string>;

const SYSTEM_KEYS = new Map<string, SystemKey>(
  (Object.keys(SYSTEM_NAMES) as SystemKey[]).flatMap((key) =>
    SYSTEM_NAMES[key].map((name): [string, SystemKey] => [name, key]),
  ),
);

export interface TemplateMistake {
  kind: "unclosed" | "no_name" | "name" | "bar" | "unknown" | "no_choice" | "reserved";
  /** Word the message quotes. */
  word?: string;
  /** Right spelling of the passage, when it can be guessed. */
  fix?: string;
}

/** Passage between double braces. */
export interface TemplateToken {
  start: number;
  end: number;
  text: string;
  system?: SystemKey;
  /** Shared by every mention of the variable. */
  field?: TemplateField;
  /** What this mention itself gives after its bar. */
  own?: TemplateField;
  mistake?: TemplateMistake;
}

export interface TemplateReading {
  tokens: TemplateToken[];
  /** Variables to fill in, in order of first mention. */
  fields: TemplateField[];
  system: SystemKey[];
}

const VARIABLE = /\{\{\s*([\p{L}\p{N}_-]+)\s*(?:\|([^{}]*))?\}\}/uy;
// What follows "{{" on the line when VARIABLE refuses it, then the closing braces found.
const PASSAGE = /\{\{([^{}\n]*)(\}{0,2})/uy;
const OPTION = String.raw`[\p{L}_-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|\[[^\]]*\]|[^\s:"'[\]][^\s:[\]]*))?`;
// Variable left open: its name, then its options as far as they are well formed; the sentence goes on after it.
const OPEN = new RegExp(String.raw`^\s*([\p{L}\p{N}_-]+)(?:\s*\|\s*(${OPTION}(?:\s*:\s*${OPTION})*)?)?`, "u");
// After the colon that separates two options: a word, then "=", another colon or the end.
const NEXT_OPTION = /\s*(?:[\p{L}_-]+\s*(?:[=:]|$)|:|$)/uy;
const SHORTCUT = /^[a-z0-9][a-z0-9_-]{0,39}$/;

const KEYWORDS = ["text", "textarea", "select", "placeholder", "default", "required", "options"] as const;
type Keyword = (typeof KEYWORDS)[number];
// After "value", words typed in place of a keyword: understood, and the fix writes the keyword.
const WORDS = new Map<string, Keyword>([
  ...KEYWORDS.map((x): [string, Keyword] => [x, x]),
  ["value", "default"],
  ["texte", "text"],
  ["paragraphe", "textarea"],
  ["liste", "select"],
  ["list", "select"],
  ["exemple", "placeholder"],
  ["example", "placeholder"],
  ["défaut", "default"],
  ["defaut", "default"],
  ["obligatoire", "required"],
  ["choix", "options"],
  ["choices", "options"],
]);

/** Shortcut accepted after `/template`. */
export function validShortcut(name: string): boolean {
  return SHORTCUT.test(name);
}

export function systemKey(name: string): SystemKey | undefined {
  return SYSTEM_KEYS.get(name.toLowerCase());
}

/** Name written for an automatic variable in the interface language. */
export function systemName(key: SystemKey, language: string): string {
  const [french, english = french] = SYSTEM_NAMES[key];
  return language === "fr" ? french : english;
}

/** Variable name without the characters a template refuses: each run of them becomes "_". */
export function cleanName(raw: string): string {
  return raw.replace(/[^\p{L}\p{N}_-]+/gu, "_");
}

/** `name`, or its first numbered form that no variable uses. */
export function freeName(name: string, used: ReadonlySet<string>): string {
  const stem = name.replace(/_\d+$/, "");
  let free = name;
  for (let n = 2; used.has(free.toLowerCase()) || systemKey(free); n++) free = `${stem}_${n}`;
  return free;
}

/** Cuts a definition at the colons that separate its options, outside quotes and lists; in a list a backslash keeps the next character (JSON). */
function splitOptions(definition: string): string[] {
  const parts: string[] = [];
  let part = "";
  let last = "";
  let quote = "";
  let inList = false;
  for (let i = 0; i < definition.length; i++) {
    const c = definition.charAt(i);
    if (c === ":" && !quote && !inList) {
      NEXT_OPTION.lastIndex = i + 1;
      if (NEXT_OPTION.test(definition)) {
        parts.push(part);
        part = last = "";
        continue;
      }
    }
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      if (last && "=[,".includes(last)) quote = c;
    } else if (c === "[") inList = true;
    else if (c === "]") inList = false;
    part += c;
    if (c.trim()) last = c;
    if (c === "\\" && quote && inList) part += definition.charAt(++i);
  }
  parts.push(part);
  return parts.map((x) => x.trim()).filter(Boolean);
}

function readValue(raw: string): string | string[] {
  const value = raw.trim();
  const quoted = /^(["'])(.*)\1$/s.exec(value);
  if (quoted) return quoted[2] ?? "";
  if (!value.startsWith("[")) return value;
  try {
    const list: unknown = JSON.parse(value);
    if (Array.isArray(list)) return list.map(String);
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
  }
  return value
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map((x) => x.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

/** Variable described by a definition, with the first word that is not a keyword. */
function readDefinition(name: string, definition: string): { field: TemplateField; unknown: string } {
  const field: TemplateField = {
    name,
    type: "text",
    placeholder: "",
    default: "",
    required: false,
    options: [],
  };
  let unknown = "";
  for (const part of splitOptions(definition)) {
    const at = part.indexOf("=");
    const value = at < 0 ? "" : readValue(part.slice(at + 1));
    const text = String(value);
    const left = (at < 0 ? part : part.slice(0, at)).trim().toLowerCase();
    const word = left === "type" ? text.toLowerCase() : left;
    const keyword = WORDS.get(word);
    if (word !== keyword && word !== "value") unknown ||= word;
    if (keyword === "placeholder" || keyword === "default") field[keyword] = text;
    else if (keyword === "required") field.required = text !== "false";
    else if (keyword === "options")
      field.options = Array.isArray(value)
        ? value
        : text
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean);
    else if (keyword) field.type = keyword;
  }
  if (field.options.length && field.type === "text") field.type = "select";
  // A default that is not one of the choices is one more choice.
  if (field.options.length && field.default && !field.options.includes(field.default))
    field.options.unshift(field.default);
  return { field, unknown };
}

/** Passage that is not a variable: what is wrong with it, or null when nothing suggests a variable. */
function readPassage(content: string, start: number): TemplateToken | null {
  PASSAGE.lastIndex = start;
  const [text = "", raw = "", braces = ""] = PASSAGE.exec(content) ?? [];
  if (braces !== "}}") {
    const [open = "", name = "", definition = ""] = OPEN.exec(raw) ?? [];
    if (!open) return null;
    const after = raw.slice(open.length).trim();
    const end = start + (braces && !after ? text.length : 2 + open.length);
    const { field, unknown } = readDefinition(name, definition);
    const cut = open.includes("|") && /^[="'[\]]/.test(after);
    const fix = unknown || cut ? {} : { fix: writeField(field) };
    return { start, end, text: content.slice(start, end), mistake: { kind: "unclosed", ...fix } };
  }
  const passage = { start, end: start + text.length, text };
  const inner = raw.trim();
  if (!inner) return { ...passage, mistake: { kind: "no_name" } };
  const [, name = "", rest = ""] = /^([\p{L}\p{N}_-]+)\s*(.*)$/u.exec(inner) ?? [];
  const { field, unknown } = readDefinition(name, rest);
  const barred = writeField(field);
  if (name && !unknown && barred !== `{{${name}}}`)
    return { ...passage, mistake: { kind: "bar", fix: barred } };
  const [left = "", ...definition] = inner.split("|");
  const cleaned = cleanName(left).replace(/^_+|(?<!_)_+$/g, "");
  const fix = cleaned && writeField(readDefinition(cleaned, definition.join("|")).field);
  return { ...passage, mistake: { kind: "name", ...(fix ? { fix } : {}) } };
}

/** Every passage between double braces, in order; a definition further on completes a bare mention. */
export function readTemplate(content: string): TemplateReading {
  const tokens: TemplateToken[] = [];
  const fields = new Map<string, { field: TemplateField; defined: boolean }>();
  const system = new Set<SystemKey>();
  for (let at = content.indexOf("{{"); at >= 0; at = content.indexOf("{{", at)) {
    VARIABLE.lastIndex = at;
    const match = VARIABLE.exec(content);
    if (!match) {
      const token = readPassage(content, at);
      if (token) tokens.push(token);
      at = token?.end ?? at + 1;
      continue;
    }
    const [text, name = "", raw = ""] = match;
    const definition = raw.trim();
    const { field, unknown } = readDefinition(name, definition);
    const token: TemplateToken = { start: at, end: at + text.length, text };
    const key = systemKey(name);
    if (key) {
      system.add(key);
      token.system = key;
      if (definition)
        token.mistake = { kind: "reserved", word: name, fix: writeField({ ...field, name: `${name}_1` }) };
    } else {
      const id = name.toLowerCase();
      const known = fields.get(id) ?? { field, defined: false };
      if (definition && !known.defined) Object.assign(known.field, field, { name: known.field.name });
      known.defined ||= !!definition;
      fields.set(id, known);
      token.field = known.field;
      if (definition) token.own = field;
      if (unknown) token.mistake = { kind: "unknown", word: unknown, fix: writeField(field) };
      else if (field.type === "select" && !field.options.length && !known.field.options.length)
        token.mistake = { kind: "no_choice" };
    }
    tokens.push(token);
    at = token.end;
  }
  return { tokens, fields: [...fields.values()].map((x) => x.field), system: [...system] };
}

// Plain strings have no escape: the value is put between the quotes it does not hold.
const quoted = (value: string): string =>
  value.includes('"') && !value.includes("'") ? `'${value}'` : `"${value.replaceAll('"', "”")}"`;

/** Passage that defines a variable, as `readTemplate` reads it back; a default that has left the choices is dropped. */
export function writeField(field: TemplateField): string {
  const list = field.type === "select";
  const kept = !list || !field.options.length || field.options.includes(field.default);
  const parts = [
    field.type !== "text" && field.type,
    list && `options=${JSON.stringify(field.options)}`,
    !list && field.placeholder && `placeholder=${quoted(field.placeholder)}`,
    kept && field.default && `default=${quoted(field.default)}`,
    // In a list, only an empty choice can be refused.
    field.required && (!list || field.options.includes("")) && "required",
  ].filter(Boolean);
  return parts.length ? `{{${field.name} | ${parts.join(":")}}}` : `{{${field.name}}}`;
}

/** Piece of a content: plain text, or a passage between double braces. */
export interface TemplatePiece {
  text: string;
  token?: TemplateToken;
}

export function cutTemplate(content: string, tokens: readonly TemplateToken[]): TemplatePiece[] {
  const pieces: TemplatePiece[] = [];
  let at = 0;
  for (const token of tokens) {
    if (token.start > at) pieces.push({ text: content.slice(at, token.start) });
    pieces.push({ text: token.text, token });
    at = token.end;
  }
  if (at < content.length) pieces.push({ text: content.slice(at) });
  return pieces;
}

/** Final text in pieces: each variable replaced by its value, the passages that are not variables left as they are. */
export function fillTemplate(
  content: string,
  { tokens }: TemplateReading,
  values: Readonly<Record<string, string>>,
  system: SystemValues,
): TemplatePiece[] {
  return cutTemplate(content, tokens).map((piece) => {
    const { system: key, field } = piece.token ?? {};
    if (key) return { ...piece, text: system[key] };
    return field ? { ...piece, text: values[field.name] ?? "" } : { text: piece.text };
  });
}

/** Content where a list given again with its choices is another choice, under a name of its own; what follows it under the old name recalls it. `around`: the text it is pasted in. */
export function separateLists(content: string, around?: TemplateReading): string {
  const { tokens, fields } = readTemplate(content);
  const used = new Set([...fields, ...(around?.fields ?? [])].map((f) => f.name.toLowerCase()));
  const given = new Set((around?.tokens ?? []).flatMap((x) => (x.own ? [x.own.name.toLowerCase()] : [])));
  const current = new Map<string, string>();
  return cutTemplate(content, tokens)
    .map(({ text, token }) => {
      if (!token?.field) return text;
      const id = token.field.name.toLowerCase();
      if (token.own?.options.length && given.has(id)) {
        const name = freeName(token.own.name, used);
        used.add(name.toLowerCase());
        current.set(id, name);
      }
      if (token.own) given.add(id);
      const name = current.get(id);
      return name ? text.replace(/^\{\{\s*[\p{L}\p{N}_-]+/u, `{{${name}`) : text;
    })
    .join("");
}

/** Mentions of `field` with their new text for it to become `next`: its first definition carries the options, the others the name alone. */
export function rewriteField(
  { tokens }: TemplateReading,
  field: TemplateField,
  next: TemplateField,
): { start: number; end: number; text: string }[] {
  const mentions = tokens.filter((x) => x.field === field);
  const carrier = mentions.find((x) => x.own) ?? mentions[0];
  return mentions.map((x) => ({
    start: x.start,
    end: x.end,
    text: x === carrier ? writeField(next) : `{{${next.name}}}`,
  }));
}

/** Values of the automatic variables, in local time. */
export function systemValues({
  now = new Date(),
  userName = "",
  clipboard = "",
}: { now?: Date; userName?: string; clipboard?: string } = {}): SystemValues {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return {
    date,
    time,
    datetime: `${date} ${time}`,
    weekday: formatDate(now, { weekday: "long" }),
    user: userName,
    clipboard,
    iso: now.toISOString(),
  };
}
