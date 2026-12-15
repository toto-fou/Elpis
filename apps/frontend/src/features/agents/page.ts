// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/agents/page.ts — Agents page: five-capability strip, grid groups, card labels and detail tabs (pure logic). */
import { capacitesAgent } from "@elpis/contracts";
import type { CleCapaciteAgent } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { effectiveCategories, configurableAgentType } from "../settings/agents";
import type { AgentForm, AgentRow } from "../settings/agents";

/** Cell state: `oui` granted, `non` absent, `verrou` removed by read-only mode (replaces Edit); the values reach `data-etat`. */
export type CellState = "oui" | "non" | "verrou";

interface CapabilityCell {
  key: CleCapaciteAgent;
  label: string;
  icon: string;
  state: CellState;
  title: string;
}

export interface AgentStrip {
  cells: CapabilityCell[];
  /** Text for screen readers. */
  srText: string;
  /** Categories of a shipped template unknown: the cells say nothing. */
  unknown: boolean;
}

/** What the strip reads of an agent: its type, effective categories and effective read-only mode. */
interface StripEntry {
  name: string;
  shipped: boolean;
  categories: readonly string[];
  readOnly: boolean;
  /** Categories of a shipped template unknown: the five cells stay absent. */
  unknown?: boolean;
}

// Literal table: an icon class built on the fly would be missing from the generated stylesheet.
const CELLS: Readonly<Record<CleCapaciteAgent, { label: TextKey; icon: string }>> = {
  lire: { label: "agents:capability.read", icon: "ph-book-open" },
  modifier: { label: "agents:capability.edit", icon: "ph-pencil-simple" },
  terminal: { label: "agents:capability.terminal", icon: "ph-terminal-window" },
  git: { label: "agents:capability.git", icon: "ph-git-branch" },
  web: { label: "agents:capability.web", icon: "ph-globe" },
};

/** The five cells in the fixed order Read, Edit, Terminal, Git, Web; computed by `capacitesAgent` like the chips. */
export function capabilityStrip(e: StripEntry): AgentStrip {
  const type = configurableAgentType(e.name, e.shipped);
  const capabilities = capacitesAgent({
    type,
    categories: e.unknown ? [] : e.categories,
    lectureSeule: e.readOnly,
  });
  const cells = capabilities.map((c): CapabilityCell => {
    const icon = CELLS[c.cle].icon;
    const label = t(CELLS[c.cle].label);
    if (c.cle === "modifier" && c.etat === "lecture_seule")
      return {
        key: c.cle,
        label,
        icon: "ph-lock-simple",
        state: "verrou",
        title: t("agents:strip.edit_removed"),
      };
    if (c.etat === "lecture_seule")
      return { key: c.cle, label, icon, state: "non", title: t("agents:strip.removed_read_only", { label }) };
    if (c.cle === "git" && c.etat === "oui" && e.readOnly && type !== "verify")
      return { key: c.cle, label, icon, state: "oui", title: t("agents:strip.git_view_only") };
    return {
      key: c.cle,
      label,
      icon,
      state: c.etat,
      title: t(c.etat === "oui" ? "agents:strip.yes" : "agents:strip.no", { label }),
    };
  });
  const can = cells.filter((c) => c.state === "oui").map((c) => c.label);
  const gitViewOnly =
    e.readOnly && type !== "verify" && cells.some((c) => c.key === "git" && c.state === "oui");
  const readOnly = gitViewOnly || cells.some((c) => c.state === "verrou");
  const list = can.length ? can.join(", ") : t("agents:strip.nothing");
  const srText = e.unknown
    ? t("agents:strip.unknown")
    : t(readOnly ? "agents:strip.can_read_only" : "agents:strip.can", { list });
  return { cells, srText, unknown: e.unknown === true };
}

/** Strip of a bank row. */
export function stripForRow(row: AgentRow, base: readonly string[]): AgentStrip {
  return capabilityStrip({
    name: row.name,
    shipped: row.template,
    categories: effectiveCategories(row, base),
    readOnly: row.read_only,
    unknown: row.template && !row.tool_categories.length,
  });
}

/** Strip of the open form, read again at each keystroke: the template's categories if none is ticked, the base for a personal agent. */
export function stripForForm(f: AgentForm, readOnly: boolean, base: readonly string[]): AgentStrip {
  const ticked = f.tool_categories.length > 0;
  const categories = ticked
    ? f.tool_categories
    : f._template
      ? (f._tplCats ?? [])
      : f.mcp_server_ids.length
        ? []
        : base;
  return capabilityStrip({
    name: f.name.trim().toLowerCase(),
    shipped: f._template,
    categories,
    readOnly,
    unknown: f._template && !categories.length,
  });
}

/** "Built-in", "Built-in · customized" or "Personal". */
export function agentKindLabel(row: Pick<AgentRow, "template" | "modified">): string {
  if (!row.template) return t("agents:kind.personal");
  return t(row.modified ? "agents:kind.customized" : "agents:kind.shipped");
}

/** "60 calls", then "· thinking" when it is on; "Default budget" without a budget. */
export function agentMeta(row: Pick<AgentRow, "max_iters" | "thinking">): string {
  const budget =
    row.max_iters > 0 ? t("agents:meta.calls", { count: row.max_iters }) : t("agents:meta.default_budget");
  return row.thinking === "on" ? t("agents:meta.with_thinking", { budget }) : budget;
}

interface AgentGroup {
  id: "livres" | "perso";
  title: string;
  agents: AgentRow[];
}

/** Grid groups: "Built-in", then "Personal · n of MAX"; the ids reach `data-agent-groupe`. */
export function agentGroups(bank: readonly AgentRow[], personalCount: number, max: number): AgentGroup[] {
  return [
    { id: "livres", title: t("agents:group.shipped"), agents: bank.filter((a) => a.template) },
    {
      id: "perso",
      title: t("agents:group.personal_count", { used: personalCount, max }),
      agents: bank.filter((a) => !a.template),
    },
  ];
}

/** Row the open form edits: a template by its name, a personal agent by its place; `null` for a new agent. */
export function formRow(bank: readonly AgentRow[], f: AgentForm | null): AgentRow | null {
  if (!f) return null;
  const found = f._template
    ? bank.find((a) => a.template && a.name === f.name)
    : f._idx >= 0
      ? bank.find((a) => !a.template && a._idx === f._idx)
      : undefined;
  return found ?? null;
}

export type DetailTab = "general" | "droits" | "outils" | "instructions";

/** Tabs of the detail view: one word each, the detail in a tooltip; the ids reach `data-agent-onglet`. */
export const DETAIL_TABS: readonly { id: DetailTab; label: TextKey; hint: TextKey }[] = [
  { id: "general", label: "agents:tabs.general.label", hint: "agents:tabs.general.hint" },
  { id: "outils", label: "agents:tabs.tools.label", hint: "agents:tabs.tools.hint" },
  { id: "droits", label: "agents:tabs.permissions.label", hint: "agents:tabs.permissions.hint" },
  { id: "instructions", label: "agents:tabs.instructions.label", hint: "agents:tabs.instructions.hint" },
];
