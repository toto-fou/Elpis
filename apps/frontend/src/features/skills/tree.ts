// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/skills/tree.ts — pure functions of the Skills page: filter, tree per scope (domains, subskills, files), frontmatter, slug. */
import type { ResumeSkill } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

export type Scope = "global" | "learned" | "user";
export const SCOPES: readonly Scope[] = ["global", "learned", "user"];

/** Parts of the tab: Global (the instance's library and its drafts), Personal (the account); the values reach `settingsSections`. */
export type SkillsPart = "global" | "perso";
export const SCOPES_OF_PART: Readonly<Record<SkillsPart, readonly Scope[]>> = {
  global: ["global", "learned"],
  perso: ["user"],
};

/** The part that shows a scope. */
export function partOfScope(scope: string): SkillsPart {
  return scope === "global" || scope === "learned" ? "global" : "perso";
}

export type SkillInventory = Record<Scope, ResumeSkill[]>;

export interface SkillNode {
  key: string;
  kind: "domain" | "skill" | "file";
  label: string;
  skill?: ResumeSkill;
  path?: string;
  children: SkillNode[];
  childSkillCount?: number;
}

type TreesByScope = Record<Scope, SkillNode[]>;

export function emptyInventory(): SkillInventory {
  return { user: [], learned: [], global: [] };
}

/** Groups filtered by the typed text (name, description, domain, tags), source order kept. */
export function filterInventory(inv: SkillInventory, filter: string): SkillInventory {
  const q = filter.trim().toLowerCase();
  const out = emptyInventory();
  for (const scope of SCOPES) {
    const list = inv[scope] || [];
    out[scope] = !q
      ? list
      : list.filter((s) => {
          const haystack =
            `${s.name || ""} ${s.description || ""} ${s.domain || ""} ${(s.tags || []).join(" ")}`.toLowerCase();
          return haystack.indexOf(q) !== -1;
        });
  }
  return out;
}

const idOf = (s: ResumeSkill): string => s.id || s.name;

/** Real tree of each scope: subskills under their parent, grouped files, domain as a folder only when not redundant. */
export function buildTrees(filtered: SkillInventory): TreesByScope {
  const out: TreesByScope = { user: [], learned: [], global: [] };
  for (const scope of SCOPES) {
    const items = filtered[scope] || [];
    const nodesByKey: Record<string, SkillNode> = {};
    for (const s of items) {
      nodesByKey[idOf(s)] = {
        key: `${scope}:${idOf(s)}`,
        kind: "skill",
        label: s.name,
        skill: s,
        children: [],
        childSkillCount: 0,
      };
    }
    const roots: SkillNode[] = [];
    for (const s of items) {
      const node = nodesByKey[idOf(s)] as SkillNode;
      const parent = s.parent_id ? nodesByKey[s.parent_id] : undefined;
      (parent ? parent.children : roots).push(node);
      if (parent) parent.childSkillCount = (parent.childSkillCount ?? 0) + 1;
    }
    for (const s of items) {
      const node = nodesByKey[idOf(s)] as SkillNode;
      for (const f of s.files || []) {
        node.children.push({
          key: `${node.key}::${f}`,
          kind: "file",
          label: f,
          path: f,
          skill: s,
          children: [],
        });
      }
    }
    const byDomain: Record<string, SkillNode> = {};
    const top: SkillNode[] = [];
    for (const r of roots) {
      const dom = (r.skill?.domain || "").trim();
      if (!dom) {
        top.push(r);
        continue;
      }
      let domainFolder = byDomain[dom];
      if (!domainFolder) {
        domainFolder = { key: `${scope}:dom:${dom}`, kind: "domain", label: dom, children: [] };
        byDomain[dom] = domainFolder;
        top.push(domainFolder);
      }
      domainFolder.children.push(r);
    }
    for (let i = 0; i < top.length; i++) {
      const n = top[i] as SkillNode;
      const lone = n.children[0];
      if (
        n.kind === "domain" &&
        n.children.length === 1 &&
        lone &&
        lone.kind === "skill" &&
        lone.skill?.name === n.label
      ) {
        top[i] = lone;
      }
    }
    out[scope] = top;
  }
  return out;
}

/** Keys of the nodes with children, to collapse the tree on opening. */
export function expandableKeys(nodes: readonly SkillNode[], acc = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (n.children.length > 0) {
      acc.add(n.key);
      expandableKeys(n.children, acc);
    }
  }
  return acc;
}

/** Removes a leading frontmatter block: the detail already shows description, tags and domain. */
export function stripFrontmatter(text: string | null | undefined): string {
  const m = /^---\s*\n[\s\S]*?\n---\s*\n?/.exec(text || "");
  return m ? (text || "").slice(m[0].length) : text || "";
}

/** Mirror of the server's `slugify_name`: accents stripped, lowercase, dashes, [a-z0-9_-]. */
export function clientSlug(s: unknown): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/ /g, "-")
    .replace(/[^a-z0-9_-]+/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
}

const SCOPE_LABELS = {
  user: "skills:scope.user",
  learned: "skills:scope.learned",
  global: "skills:scope.global",
} as const satisfies Record<Scope, TextKey>;

/** Name of a scope as the interface shows it. */
export function scopeLabel(scope: string): string {
  return t(
    scope === "user" ? SCOPE_LABELS.user : scope === "learned" ? SCOPE_LABELS.learned : SCOPE_LABELS.global,
  );
}

export function descendants(inv: SkillInventory, scope: Scope, id: string): ResumeSkill[] {
  return (inv[scope] || []).filter((s) => idOf(s).indexOf(`${id}/`) === 0);
}

export function childrenOf(inv: SkillInventory, sk: ResumeSkill | null): ResumeSkill[] {
  if (!sk) return [];
  const id = idOf(sk);
  const scope = (sk.source || "user") as Scope;
  return (inv[scope] || []).filter((s) => s.parent_id === id);
}

export function breadcrumb(inv: SkillInventory, d: ResumeSkill | null): ResumeSkill[] {
  if (!d || !d.parent_id) return [];
  const byId: Record<string, ResumeSkill> = {};
  for (const s of inv[(d.source || "user") as Scope] || []) byId[idOf(s)] = s;
  const chain: ResumeSkill[] = [];
  let p: string | null = d.parent_id;
  while (p && byId[p]) {
    const s = byId[p] as ResumeSkill;
    chain.unshift(s);
    p = s.parent_id;
  }
  return chain;
}
