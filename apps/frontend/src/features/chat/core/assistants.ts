// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/assistants.ts — descriptors of the creation assistants (skill, routine, appearance, agent): framing fields, tools to tick, pinned skill and opening message; a new assistant is one descriptor here. */
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";

export interface AssistantField {
  key: string;
  label: TextKey;
  type: "input" | "textarea" | "choice";
  required?: boolean;
  placeholder?: TextKey;
  options?: TextKey[];
  /** Two consecutive `half` fields share a row. */
  half?: boolean;
}

/** Prefix of a `missing` key that names an account setting turned off rather than a tool category. */
export const SETTING_PREFIX = "reglage:";
/** Prefix of a `missing` key that names an instance feature turned off by the administrator (`features`). */
export const FEATURE_PREFIX = "fonction:";

export interface AssistantDescriptor {
  id: string;
  title: TextKey;
  intro: TextKey;
  fields: AssistantField[];
  button: TextKey;
  /** Tool categories ticked in the new chat (skills are always there). */
  categories?: string[];
  /** Toasts of a missing prerequisite: key = missing tool category, `reglage:<key>` for an account setting turned off or `fonction:<key>` for a feature turned off by the administrator. */
  missing?: Record<string, TextKey>;
  skill: { name: string; description: TextKey };
  lead: TextKey;
  instruction: TextKey;
}

export interface AssistantState {
  open: boolean;
  id: string;
  values: Record<string, string>;
}

export const ASSISTANTS: Readonly<Record<string, AssistantDescriptor>> = {
  skill: {
    id: "skill",
    title: "chat:core.assistants.skill.title",
    intro: "chat:core.assistants.skill.intro",
    fields: [
      {
        key: "sujet",
        label: "chat:core.assistants.skill.subject",
        type: "input",
        required: true,
        placeholder: "chat:core.assistants.skill.subject_placeholder",
      },
      {
        key: "objectif",
        label: "chat:core.assistants.skill.goal",
        type: "textarea",
        placeholder: "chat:core.assistants.skill.goal_placeholder",
      },
      {
        key: "domaine",
        label: "chat:core.assistants.skill.domain",
        type: "input",
        placeholder: "chat:core.assistants.skill.domain_placeholder",
        half: true,
      },
      {
        key: "scripts",
        label: "chat:core.assistants.skill.scripts",
        type: "choice",
        options: [
          "chat:core.assistants.skill.scripts_yes",
          "chat:core.assistants.skill.scripts_no",
          "chat:core.assistants.skill.scripts_maybe",
        ],
        half: true,
      },
    ],
    button: "chat:core.assistants.start",
    categories: ["fs"],
    skill: { name: "create-a-skill", description: "chat:core.assistants.skill.skill_description" },
    lead: "chat:core.assistants.skill.lead",
    instruction: "chat:core.assistants.skill.instruction",
  },
  routine: {
    id: "routine",
    title: "chat:core.assistants.routine.title",
    intro: "chat:core.assistants.routine.intro",
    fields: [
      {
        key: "objectif",
        label: "chat:core.assistants.routine.goal",
        type: "textarea",
        required: true,
        placeholder: "chat:core.assistants.routine.goal_placeholder",
      },
      {
        key: "quand",
        label: "chat:core.assistants.routine.when",
        type: "input",
        placeholder: "chat:core.assistants.routine.when_placeholder",
      },
      {
        key: "resultat",
        label: "chat:core.assistants.routine.result",
        type: "textarea",
        placeholder: "chat:core.assistants.routine.result_placeholder",
      },
    ],
    button: "chat:core.assistants.start",
    missing: {
      [`${SETTING_PREFIX}routine_tool_enabled`]: "chat:core.assistants.routine.disabled",
    },
    skill: { name: "create-a-routine", description: "chat:core.assistants.routine.skill_description" },
    lead: "chat:core.assistants.routine.lead",
    instruction: "chat:core.assistants.routine.instruction",
  },
  apparence: {
    id: "apparence",
    title: "chat:core.assistants.skin.title",
    intro: "chat:core.assistants.skin.intro",
    fields: [
      {
        key: "ambiance",
        label: "chat:core.assistants.skin.mood",
        type: "textarea",
        required: true,
        placeholder: "chat:core.assistants.skin.mood_placeholder",
      },
      {
        key: "couleurs",
        label: "chat:core.assistants.skin.colors",
        type: "input",
        placeholder: "chat:core.assistants.skin.colors_placeholder",
        half: true,
      },
      {
        key: "base",
        label: "chat:core.assistants.skin.base",
        type: "choice",
        options: [
          "chat:core.assistants.skin.base_light",
          "chat:core.assistants.skin.base_dark",
          "chat:core.assistants.skin.base_both",
        ],
        half: true,
      },
    ],
    button: "chat:core.assistants.start",
    skill: { name: "appearance", description: "chat:core.assistants.skin.skill_description" },
    lead: "chat:core.assistants.skin.lead",
    instruction: "chat:core.assistants.skin.instruction",
  },
  agent: {
    id: "agent",
    title: "chat:core.assistants.agent.title",
    intro: "chat:core.assistants.agent.intro",
    fields: [
      {
        key: "nom",
        label: "chat:core.assistants.agent.name",
        type: "input",
        required: true,
        placeholder: "chat:core.assistants.agent.name_placeholder",
      },
      {
        key: "mission",
        label: "chat:core.assistants.agent.mission",
        type: "textarea",
        required: true,
        placeholder: "chat:core.assistants.agent.mission_placeholder",
      },
      {
        key: "outils",
        label: "chat:core.assistants.agent.tools",
        type: "input",
        placeholder: "chat:core.assistants.agent.tools_placeholder",
      },
      {
        key: "contraintes",
        label: "chat:core.assistants.agent.constraints",
        type: "textarea",
        placeholder: "chat:core.assistants.agent.constraints_placeholder",
      },
    ],
    button: "chat:core.assistants.start",
    missing: {
      [`${FEATURE_PREFIX}agents`]: "chat:core.assistants.agent.disabled",
    },
    skill: { name: "create-an-agent", description: "chat:core.assistants.agent.skill_description" },
    lead: "chat:core.assistants.agent.lead",
    instruction: "chat:core.assistants.agent.instruction",
  },
};

/** Lines of the framing message: one `**Label:** value` line per filled field (the label's trailing "?" is dropped). */
export function framingLines(d: AssistantDescriptor, values: Record<string, string>): string[] {
  const lines = [t(d.lead)];
  for (const f of d.fields) {
    const v = (values[f.key] || "").trim();
    if (v) lines.push(t("chat:core.assistants.line", { label: t(f.label).replace(/\s*\?$/, ""), value: v }));
  }
  lines.push("", t(d.instruction));
  return lines;
}

/** Empty initial values of a descriptor, optionally prefilled. */
export function initialValues(
  d: AssistantDescriptor,
  prefill: Record<string, string> = {},
): Record<string, string> {
  return Object.fromEntries(d.fields.map((f) => [f.key, prefill[f.key] ?? ""]));
}
