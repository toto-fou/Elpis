// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/setting.ts — what a setting of the console is: its words, its control, its limits; how its value is written and what is wrong with it. */
import type { Right } from "@elpis/contracts";

import { formatList, formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { asObject } from "../../../utils/json-read";
import type { BlockId } from "../state";
import { rightText } from "./rights";
import type { RightOptions } from "./rights";

export type Field = `${BlockId}:${string}`;
/** Reads the edited value of a setting. */
export type Read = (field: Field) => unknown;
/** Lists read from the server that some options come from. */
export interface Lists {
  readonly toolCategories: readonly { readonly name: string; readonly label: string }[];
  readonly groupsList: readonly { readonly id: number; readonly name: string }[];
  readonly mascots: readonly Option[];
  readonly rights: RightOptions;
}

/** What a number counts: it is shown divided by `scale`. `seconds`: a duration, of so many seconds each; `manner`: how it counts ("at once"), never written after a value. */
export interface Unit {
  readonly text: TextKey;
  readonly scale?: number;
  readonly seconds?: number;
  readonly manner?: true;
}
export const SECONDS: Unit = { text: "admin:units.second", seconds: 1 };
export const MINUTES: Unit = { text: "admin:units.minute", seconds: 1, scale: 60 };
export const HOURS: Unit = { text: "admin:units.hour", seconds: 3600 };
export const DAYS: Unit = { text: "admin:units.day", seconds: 86_400 };
export const GIGABYTES: Unit = { text: "admin:units.gigabyte", scale: 1024 };
export const KILOBYTES: Unit = { text: "admin:units.kilobyte", scale: 1024 };
export const PERCENT: Unit = { text: "admin:units.percent" };
export const PIXELS: Unit = { text: "admin:units.pixel" };
export const TOKENS: Unit = { text: "admin:units.token" };
export const AT_ONCE: Unit = { text: "admin:units.at_once", manner: true };
export const AT_MOST: Unit = { text: "admin:units.at_most", manner: true };

export interface Option {
  readonly value: string | number;
  /** A text of the catalogue, or the name itself. */
  readonly label?: TextKey;
  readonly name?: string;
}
type Options = readonly Option[] | ((read: Read, lists: Lists) => readonly Option[]);

interface Base {
  readonly field: Field;
  readonly label: TextKey;
  readonly hint?: TextKey;
  readonly advanced?: true;
  readonly when?: (read: Read) => boolean;
  /** What is wrong beyond the limits of the control. */
  readonly problem?: (read: Read) => TextKey | null;
  /** Other values written with this one: the save bar counts them as part of it. */
  readonly along?: Readonly<Partial<Record<Field, (value: unknown) => unknown>>>;
}
type Kind =
  /** `model`: a name read from the service. */
  | { readonly kind: "switch" | "model" | "icon" | "color" }
  /** What accounts may do: chosen in the table of rights, read elsewhere. */
  | { readonly kind: "right"; readonly right: Right }
  /** Drawn by its page: in the slot of this name, or with others in a block. */
  | { readonly kind: "own"; readonly part?: string }
  | { readonly kind: "image"; readonly crop?: true }
  | {
      readonly kind: "text" | "area" | "address" | "secret";
      readonly placeholder?: TextKey;
      readonly example?: string;
      /** The value is a list, one item per line or separated by commas; only the items of this shape are kept. */
      readonly list?: "lines" | "commas";
      readonly accepts?: RegExp;
      /** Written in the text's own typeface: a name, a sentence. */
      readonly prose?: true;
    }
  | {
      readonly kind: "number";
      readonly min: number;
      readonly max: number;
      readonly step?: number;
      readonly unit?: Unit;
      /** What 0 means; it is then allowed below `min`. */
      readonly zero?: TextKey;
      /** Values offered in a list, any other being typed. */
      readonly usual?: readonly number[];
    }
  | { readonly kind: "choice"; readonly options: Options }
  /** Several of the options; `joined`: kept as one text separated by commas; `least`: the last one stays. */
  | { readonly kind: "chips"; readonly options: Options; readonly joined?: true; readonly least?: true };
export type Setting = Base & Kind;
export type SettingOf<K extends Setting["kind"]> = Extract<Setting, { kind: K }>;
type NumberSetting = SettingOf<"number">;

const SPANS = [
  ["year", 31_536_000, 1],
  ["month", 2_592_000, 3],
  ["day", 86_400, 2],
  ["hour", 3600, 1],
  ["minute", 60, 1],
] as const;
/** A duration in the largest unit that writes it whole: 8 h, 7 days, 6 months. */
export function durationText(length: number): string {
  const fits = SPANS.find(([, size, least]) => length % size === 0 && length >= size * least);
  const [unit, size] = fits ?? ["second", 1];
  return formatNumber(length / size, { style: "unit", unit, unitDisplay: size < 86_400 ? "short" : "long" });
}

/** The number as its control shows it. */
export const shownNumber = (s: NumberSetting, value: number): number =>
  Math.round((value / (s.unit?.scale ?? 1)) * 1000) / 1000;
export const unitText = ({ unit }: NumberSetting, count = 0): string => (unit ? t(unit.text, { count }) : "");

export const optionText = (o: Option): string => (o.label ? t(o.label) : (o.name ?? String(o.value)));
export const optionsOf = (s: Setting, read: Read, lists: Lists): readonly Option[] =>
  s.kind !== "choice" && s.kind !== "chips"
    ? []
    : typeof s.options === "function"
      ? s.options(read, lists)
      : s.options;

/** The values chosen by chips, whichever way they are kept. */
export const chosen = (value: unknown): (string | number)[] =>
  Array.isArray(value)
    ? (value as (string | number)[])
    : String(value ?? "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);

export function numberText(s: NumberSetting, value: number): string {
  if (value === 0 && s.zero) return t(s.zero);
  if (s.unit?.seconds && value) return durationText(value * s.unit.seconds);
  const shown = shownNumber(s, value);
  const written = formatNumber(shown, { maximumFractionDigits: 3 });
  return s.unit && !s.unit.manner ? `${written}\u00a0${unitText(s, shown)}` : written;
}

/** An item of a list: itself, or the name of what it describes. */
const itemText = (item: unknown): string => {
  const { name, id } = asObject(item);
  return String(typeof item === "object" ? (name ?? id ?? "") : item);
};

/** A value of which nothing else is known; `""` when it is empty or has parts of its own. */
export function plainText(value: unknown): string {
  if (typeof value === "boolean") return t(value ? "admin:settings.yes" : "admin:settings.no");
  if (typeof value === "number") return formatNumber(value, { useGrouping: "min2" });
  if (Array.isArray(value)) return value.map(itemText).filter(Boolean).join(", ");
  return typeof value === "object" || value === undefined ? "" : String(value as string);
}

/** A value of the setting as the console writes it; `""` when it is empty. */
export function valueText(s: Setting, value: unknown, read: Read, lists: Lists): string {
  const option = s.kind === "choice" && optionsOf(s, read, lists).find((o) => o.value === value);
  if (option) return optionText(option);
  const missing = value === undefined || value === null;
  if (missing && s.field.startsWith("rights:")) return t("admin:rights.shared");
  if (s.kind === "right") return rightText(s.right, value, lists.rights);
  if (missing || value === "" || typeof value === "boolean") return plainText(value);
  if (s.kind === "number") return numberText(s, Number(value));
  if (s.kind === "chips") {
    const kept = chosen(value);
    const options = optionsOf(s, read, lists);
    const names = kept.map((v) => {
      const option = options.find((o) => o.value === v);
      return option ? optionText(option) : String(v);
    });
    return names.length ? formatList(names) : t("admin:settings.none");
  }
  return plainText(value);
}

/** What is wrong with the value of a setting, `""` when nothing is. */
export function problemOf(s: Setting, read: Read): string {
  const other = s.problem?.(read);
  if (other) return t(other);
  if (s.kind !== "number") return "";
  const value = read(s.field);
  if (typeof value === "number" && ((value >= s.min && value <= s.max) || (value === 0 && s.zero))) return "";
  return t("admin:settings.between", { min: numberText(s, s.min), max: numberText(s, s.max) });
}
