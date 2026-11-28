// SPDX-License-Identifier: MIT
/** apps/core/src/appearance/skin-schema.ts — what the registries of built-in skins and mascots may hold: entries read one by one, a field that does not read is absent and traced. */
import { estDict, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

/** A skin of the registry served to every account (built-in entries and stored imports share this shape). */
export type SkinEntry = {
  id: string;
  label: string;
  desc: string;
  darkBase: boolean;
  sw: string[];
  builtin: boolean;
  enabled_by_default: boolean;
  brand?: Dict;
  mascot?: string;
  palettes?: readonly unknown[];
  version?: string;
  author?: string;
  license?: string;
  tokens?: { light: Record<string, string>; dark: Record<string, string> };
  has_css?: boolean;
  has_editeur?: boolean;
  rev?: string;
};

export type AliasSkin = { readonly skin: string; readonly palette: string };

export type MascotEntry = { id: string; label: string; apercu?: false };

/** Own value of `key` (an inherited name such as `constructor` is not a field). */
export function ownValue(d: Dict, key: string): unknown {
  return Object.hasOwn(d, key) ? d[key] : undefined;
}

/** Trace of a field or entry that does not read: where it is and what it is called, never what it holds. */
export function traceUnreadable(where: string, what: string): void {
  warnThrottled(`[skins] ${where}: ${what} unreadable`, new Error("read as absent"));
}

/** Field `key` of `raw` through `schema`: absent or null is absent; a value that does not read is absent too, traced. */
function readField<S extends z.ZodType>(
  raw: Dict,
  key: string,
  schema: S,
  where: string,
): z.output<S> | undefined {
  const value = ownValue(raw, key);
  if (value === undefined || value === null) return undefined;
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  traceUnreadable(where, `field ${key}`);
  return undefined;
}

const TEXT = z.string();
const FLAG = z.boolean();
const TEXT_LIST = z.array(z.string());
const NAMED_OBJECT = z.record(z.string(), z.unknown());
const ANY_LIST = z.array(z.unknown());

/** A built-in registry entry; `null` for what is not an object with a text id (skipped, traced). */
function builtinEntry(raw: unknown): SkinEntry | null {
  const id = estDict(raw) ? ownValue(raw, "id") : undefined;
  if (!estDict(raw) || typeof id !== "string") {
    traceUnreadable("built-in registry", "entry without a text id");
    return null;
  }
  const where = `built-in skin ${id || "(empty id)"}`;
  const flag = (key: string): boolean | undefined => readField(raw, key, FLAG, where);
  const enabled = ownValue(raw, "enabled_by_default");
  const entry: SkinEntry = {
    id,
    label: readField(raw, "label", TEXT, where) ?? "",
    desc: readField(raw, "desc", TEXT, where) ?? "",
    darkBase: flag("darkBase") ?? false,
    sw: readField(raw, "sw", TEXT_LIST, where) ?? [],
    builtin: true,
    // Absent: offered; a value that is not a boolean offers nothing.
    enabled_by_default: enabled === undefined ? true : (flag("enabled_by_default") ?? false),
  };
  const brand = readField(raw, "brand", NAMED_OBJECT, where);
  if (brand !== undefined && Object.keys(brand).length > 0) entry.brand = { ...brand };
  const mascot = readField(raw, "mascot", TEXT, where);
  if (mascot) entry.mascot = mascot;
  const palettes = readField(raw, "palettes", ANY_LIST, where);
  if (palettes !== undefined && palettes.length > 0) entry.palettes = palettes;
  for (const key of ["version", "author", "license"] as const) {
    const value = readField(raw, key, TEXT, where);
    if (value !== undefined) entry[key] = value;
  }
  return entry;
}

/** Entries of the built-in registry (`skins.json`), in order; a document or list of another shape throws. */
export function parseBuiltinRegistry(doc: unknown): SkinEntry[] {
  if (!estDict(doc)) throw new TypeError("registry: object expected");
  const skins = ownValue(doc, "skins");
  if (skins === undefined || skins === null) return [];
  if (!Array.isArray(skins)) throw new TypeError("registry: list of skins expected");
  const entries: SkinEntry[] = [];
  const items: readonly unknown[] = skins;
  for (const raw of items) {
    const entry = builtinEntry(raw);
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

const ALIAS_ENTRY = z.object({ skin: z.string(), palette: z.string().default("") });

/** Merged old skins (`alias`): id to the skin and palette that replace it; an entry that does not read is left out, traced. */
export function parseAliasTable(doc: unknown): Map<string, AliasSkin> {
  const out = new Map<string, AliasSkin>();
  if (!estDict(doc)) throw new TypeError("registry: object expected");
  const table = ownValue(doc, "alias");
  if (table === undefined || table === null) return out;
  if (!estDict(table)) {
    traceUnreadable("built-in registry", "field alias");
    return out;
  }
  for (const [id, raw] of Object.entries(table)) {
    const parsed = ALIAS_ENTRY.safeParse(raw);
    if (parsed.success) out.set(id, { skin: parsed.data.skin, palette: parsed.data.palette });
    else traceUnreadable("built-in registry", "an alias entry");
  }
  return out;
}

/** Mascots of `mascottes.json`: an entry without a non-empty text id is skipped; an unreadable label gives the id; only `apercu: false` hides a mascot from the previews. */
export function parseMascotRegistry(doc: unknown): MascotEntry[] {
  if (!estDict(doc)) throw new TypeError("registry: object expected");
  const list = ownValue(doc, "mascottes");
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new TypeError("registry: list of mascots expected");
  const out: MascotEntry[] = [];
  const items: readonly unknown[] = list;
  for (const raw of items) {
    const id = estDict(raw) ? ownValue(raw, "id") : undefined;
    if (!estDict(raw) || typeof id !== "string" || id === "") {
      traceUnreadable("mascot registry", "entry without a text id");
      continue;
    }
    const entry: MascotEntry = { id, label: readField(raw, "label", TEXT, `mascot ${id}`) || id };
    if (ownValue(raw, "apercu") === false) entry.apercu = false;
    out.push(entry);
  }
  return out;
}
