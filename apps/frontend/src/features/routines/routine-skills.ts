// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/routines/routine-skills.ts — skills attachable to a routine: picker tree, known or orphan ids, labels. */
import type { ResumeSkill } from "@elpis/contracts";

import { t } from "../../platform/i18n";

/** Mirror of the server's ceiling. */
export const MAX_ROUTINE_SKILLS = 12;

export interface SkillNode {
  skill: ResumeSkill;
  children: ResumeSkill[];
}

const idOf = (s: ResumeSkill): string => s.id || s.name;

export function knownIds(list: readonly ResumeSkill[]): Set<string> {
  const known = new Set<string>();
  for (const s of list) {
    known.add(idOf(s));
    if (s.name) known.add(s.name);
  }
  return known;
}

/** Expandable roots with their descendants (qualified id prefix); orphans stay flat. */
export function skillTree(list: readonly ResumeSkill[]): SkillNode[] {
  const roots = list.filter((s) => !s.parent_id);
  const claimed = new Set(roots.map(idOf));
  const nodes = roots.map((r) => {
    const rid = idOf(r);
    const children = list.filter((s) => s.parent_id && (s.id || "").indexOf(`${rid}/`) === 0);
    children.forEach((c) => claimed.add(idOf(c)));
    return { skill: r, children };
  });
  for (const s of list) if (!claimed.has(idOf(s))) nodes.push({ skill: s, children: [] });
  return nodes;
}

/** Drops unknown ids (the server would refuse them); list not loaded: everything is kept. */
export function pruneSkills(
  ids: readonly unknown[] | null | undefined,
  loaded: boolean,
  list: readonly ResumeSkill[],
): string[] {
  const clean = (ids || []).filter((id): id is string => typeof id === "string" && id.trim() !== "");
  if (!loaded) return clean;
  const known = knownIds(list);
  return clean.filter((id) => known.has(id));
}

export function leafLabel(child: ResumeSkill, root: ResumeSkill): string {
  const cid = idOf(child);
  const rid = idOf(root);
  return cid.indexOf(`${rid}/`) === 0 ? cid.slice(rid.length + 1) : cid;
}

export function descendantCount(id: string, loaded: boolean, list: readonly ResumeSkill[]): number {
  if (!loaded) return 0;
  const prefix = `${id}/`;
  return list.filter((s) => (s.id || "").indexOf(prefix) === 0).length;
}

/** Domain badge, empty when the displayed id already shows it. */
export function domainBadge(s: Pick<ResumeSkill, "domain" | "id" | "name"> | null | undefined): string {
  const dom = s?.domain || "";
  if (!dom) return "";
  const shown = s?.id || s?.name || "";
  if (shown === dom || shown.indexOf(`${dom}/`) === 0) return "";
  return dom;
}

export function skillTooltip(id: string, loaded: boolean, list: readonly ResumeSkill[]): string {
  const s = list.find((x) => idOf(x) === id || x.name === id);
  if (s) return s.description || "";
  return loaded ? t("routines:skills.not_found") : "";
}
