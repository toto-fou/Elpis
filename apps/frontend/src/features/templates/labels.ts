// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/templates/labels.ts — icons and labels of the variables of a prompt template, summary of what a template asks for. */
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { systemKey } from "./syntax";
import type { FieldType, SystemKey, TemplateReading } from "./syntax";

/** Kinds of variable to fill in: icon, label, hint and name given to a new one. */
export const FIELD_TYPES = {
  text: {
    icon: "ph-text-t",
    label: "settings:templates.types.text",
    hint: "settings:templates.type_hints.text",
    name: "settings:templates.new_names.text",
  },
  textarea: {
    icon: "ph-text-align-left",
    label: "settings:templates.types.textarea",
    hint: "settings:templates.type_hints.textarea",
    name: "settings:templates.new_names.textarea",
  },
  select: {
    icon: "ph-list-bullets",
    label: "settings:templates.types.select",
    hint: "settings:templates.type_hints.select",
    name: "settings:templates.new_names.select",
  },
} as const satisfies Record<FieldType, Record<"icon" | "label" | "hint" | "name", string>>;

/** Automatic variables offered by the list, with their icon and label. */
export const SYSTEM_VARIABLES = {
  date: { icon: "ph-calendar-blank", label: "common:variables.date" },
  time: { icon: "ph-clock", label: "common:variables.time" },
  datetime: { icon: "ph-calendar-check", label: "common:variables.datetime" },
  weekday: { icon: "ph-sun", label: "common:variables.weekday" },
  user: { icon: "ph-user", label: "common:variables.user" },
  clipboard: { icon: "ph-clipboard-text", label: "common:variables.clipboard" },
  iso: { icon: "ph-calendar-check", label: "common:variables.iso" },
} as const satisfies Record<SystemKey, { icon: string; label: TextKey }>;

/** Name of a variable as the screens show it. */
export function fieldLabel(name: string): string {
  const key = systemKey(name);
  return key ? t(SYSTEM_VARIABLES[key].label) : name.replaceAll("_", " ");
}

/** What a template asks for, then what it fills in itself. */
export function templateSummary({ fields, system }: TemplateReading): string {
  return [...fields.map((f) => fieldLabel(f.name)), ...system.map((k) => t(SYSTEM_VARIABLES[k].label))].join(
    ", ",
  );
}

export const newChoices = (): string[] => [1, 2].map((n) => t("settings:templates.new_choice", { n }));
