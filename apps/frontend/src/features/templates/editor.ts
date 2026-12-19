// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/templates/editor.ts — editing of a template content: variables proposed at the cursor, variable being set, mistakes to show. */
import { computed, ref, watch } from "vue";
import type { Ref, ShallowRef } from "vue";

import { activeLanguage, t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { useLayer } from "../../utils/layers";
import { foldText } from "../settings/help-render";
import { FIELD_TYPES, fieldLabel, newChoices, SYSTEM_VARIABLES } from "./labels";
import {
  freeName,
  readTemplate,
  rewriteField,
  separateLists,
  systemName,
  systemValues,
  writeField,
} from "./syntax";
import type { FieldType, SystemKey, TemplateField, TemplateReading, TemplateToken } from "./syntax";

/** Row of the list proposed at the cursor. */
export interface VariableRow {
  group: TextKey;
  icon: string;
  label: string;
  hint: string;
  /** Passage the row writes. */
  text: string;
  /** Variable the row creates. */
  creates?: { name: string; type: FieldType };
}

const matches = (query: string, ...texts: string[]): boolean => {
  const q = foldText(query);
  return texts.some((x) => [x, ...x.split(/[\s_-]+/)].some((word) => foldText(word).startsWith(q)));
};

/** Rows for the name typed after the braces: kinds of new variable, automatic ones, those already used; what matches the name goes first. */
function variableRows(query: string, { fields }: TemplateReading, userName: string): VariableRow[] {
  const values = systemValues({ userName, clipboard: t("settings:templates.copied_text") });
  const taken = new Set(fields.map((f) => f.name.toLowerCase()));
  const create = (Object.keys(FIELD_TYPES) as FieldType[]).map((type): VariableRow => {
    const { icon, label, hint, name: base } = FIELD_TYPES[type];
    const name = freeName(query || t(base), taken);
    const options = type === "select" ? newChoices() : [];
    const text = writeField({ name, type, options, placeholder: "", default: "", required: false });
    return {
      group: "settings:templates.groups.fields",
      icon,
      label: t(label),
      hint: t(hint),
      text,
      creates: { name, type },
    };
  });
  const system = (Object.keys(SYSTEM_VARIABLES) as SystemKey[])
    .filter((key) => key !== "iso")
    .map((key): VariableRow => ({
      group: "settings:templates.groups.system",
      icon: SYSTEM_VARIABLES[key].icon,
      label: t(SYSTEM_VARIABLES[key].label),
      hint: values[key],
      text: `{{${systemName(key, activeLanguage.value)}}}`,
    }));
  const used = fields.map((f): VariableRow => ({
    group: "settings:templates.groups.used",
    icon: FIELD_TYPES[f.type].icon,
    label: fieldLabel(f.name),
    hint: t("settings:templates.same_value"),
    text: `{{${f.name}}}`,
  }));
  if (!query) return [...create, ...system, ...used];
  const known = [...used, ...system].filter((x) => matches(query, x.label, x.text.slice(2, -2)));
  return [...known, ...create];
}

interface VariableMenu {
  /** Start of the passage the chosen row replaces, which ends at the cursor. */
  from: number;
  query: string;
  index: number;
}

/** Part of a variable's sheet to fill in right after its creation. */
export type SheetPart = "name" | "choices";

export function useTemplateEditor(
  content: Ref<string>,
  input: Readonly<ShallowRef<HTMLTextAreaElement | null>>,
  userName: () => string,
) {
  const reading = computed(() => readTemplate(content.value));
  const cursor = ref(-1);
  const menu = ref<VariableMenu | null>(null);
  /** Variable whose sheet is open. */
  const active = ref("");
  /** Place of the list in the text, kept while it fades out. */
  const anchor = computed<number>((last = -1) => menu.value?.from ?? last);
  let dismissed = -1;

  const rows = computed(() => (menu.value ? variableRows(menu.value.query, reading.value, userName()) : []));
  const field = computed(
    () => reading.value.fields.find((f) => f.name.toLowerCase() === active.value.toLowerCase()) ?? null,
  );
  // A variable gone from the text does not bring its sheet back.
  watch(field, (f) => {
    if (!f) active.value = "";
  });
  // A passage still open is being typed as long as the cursor stays on its line.
  const typing = ({ start, end, mistake }: TemplateToken): boolean =>
    cursor.value > start &&
    (cursor.value < end ||
      (mistake?.kind === "unclosed" && !/[{}\n]/.test(content.value.slice(start + 2, cursor.value))));
  const mistakes = computed(() => reading.value.tokens.filter((x) => x.mistake && !typing(x)));

  /** Follows the text and the cursor: the list opens on the name typed after "{{" and closes when the cursor leaves it. */
  function follow(): void {
    const el = input.value;
    if (!el) return;
    content.value = el.value;
    const at = el.selectionStart === el.selectionEnd ? el.selectionEnd : -1;
    cursor.value = at;
    const typed = at < 0 ? null : /\{\{ ?([\p{L}\p{N}_-]*)$/u.exec(el.value.slice(0, at));
    if (!typed || /^[^{}\n]*\}\}/.test(el.value.slice(at))) {
      dismissed = -1;
      if (menu.value?.from !== at) menu.value = null;
      return;
    }
    const [, query = ""] = typed;
    if (typed.index === dismissed) return;
    const same = menu.value?.from === typed.index && menu.value.query === query;
    if (!same) menu.value = { from: typed.index, query, index: 0 };
  }

  function leave(): void {
    cursor.value = -1;
    menu.value = null;
  }

  /** Button: opens the list at the cursor, after the variable it stands in. */
  function toggleMenu(): void {
    const el = input.value;
    if (!el) return;
    if (menu.value) return dismiss();
    el.focus();
    const within = reading.value.tokens.find((x) => el.selectionEnd > x.start && el.selectionEnd < x.end);
    const at = within?.end ?? el.selectionEnd;
    el.setSelectionRange(at, at);
    dismissed = -1;
    follow();
    menu.value ??= { from: at, query: "", index: 0 };
  }

  function dismiss(): void {
    dismissed = menu.value?.from ?? -1;
    menu.value = null;
  }

  /** Replaces a passage as if it were typed: Ctrl+Z gives it back. */
  function type(from: number, to: number, text: string): void {
    const el = input.value;
    if (!el) return;
    el.focus();
    el.setSelectionRange(from, to);
    if (!document.execCommand("insertText", false, text)) el.setRangeText(text, from, to, "end");
    follow();
  }

  /** A list pasted again is another choice: it gets a name of its own. */
  function paste(e: ClipboardEvent): void {
    const el = input.value;
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!el) return;
    const { selectionStart, selectionEnd, value } = el;
    const separate = separateLists(
      text,
      readTemplate(value.slice(0, selectionStart) + value.slice(selectionEnd)),
    );
    if (separate === text) return;
    e.preventDefault();
    type(selectionStart, selectionEnd, separate);
  }

  /** Writes the chosen variable; gives the part of its sheet to fill in next, if any. */
  function pick(row: VariableRow | undefined): SheetPart | null {
    const m = menu.value;
    if (!m || !row) return null;
    menu.value = null;
    type(m.from, cursor.value, row.text);
    const part = !row.creates ? null : !m.query ? "name" : row.creates.type === "select" ? "choices" : null;
    active.value = part && row.creates ? row.creates.name : "";
    return part;
  }

  function fix({ start, end, mistake }: TemplateToken): void {
    if (mistake?.fix) type(start, end, mistake.fix);
  }

  /** The text stays the only source: the sheet rewrites the variable in it, the cursor keeps its place. */
  function update(next: TemplateField): void {
    const el = input.value;
    if (!el || !field.value) return;
    for (const { start, end, text } of rewriteField(reading.value, field.value, next).reverse())
      el.setRangeText(text, start, end, "preserve");
    el.setSelectionRange(el.selectionEnd, el.selectionEnd);
    content.value = el.value;
    active.value = next.name;
  }

  function closeSheet(): void {
    active.value = "";
    input.value?.focus();
  }

  /** Click in the text: the variable under the cursor opens its sheet. */
  function openAtCursor(): void {
    follow();
    const at = cursor.value;
    const token = reading.value.tokens.find((x) => x.field && at > x.start && at < x.end);
    if (token?.field) active.value = token.field.name;
  }

  useLayer(() => menu.value !== null, dismiss);
  useLayer(() => field.value !== null, closeSheet);

  return {
    reading,
    menu,
    anchor,
    rows,
    active,
    field,
    mistakes,
    follow,
    leave,
    toggleMenu,
    paste,
    pick,
    fix,
    update,
    closeSheet,
    openAtCursor,
  };
}
