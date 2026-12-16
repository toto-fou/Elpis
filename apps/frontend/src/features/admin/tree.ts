// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/tree.ts — expanded tree of the console (groups and pages always visible) and search filter of the pages. */
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { ADMIN_FIELDS, fieldLabel } from "./field-index";
import type { PageAdmin } from "./registry";

interface GroupTree {
  readonly id: string;
  readonly labelKey: TextKey;
  readonly icon: string;
  readonly pages: readonly string[];
}

/** Groups of the expanded navigation: same pages as the registry, except Subagents and HTTPS access filed with their subject. */
export const EXPANDED_TREE: readonly GroupTree[] = Object.freeze([
  { id: "overview", labelKey: "admin:nav.groups.overview", icon: "ph-squares-four", pages: ["overview"] },
  {
    id: "supervision",
    labelKey: "admin:nav.groups.supervision",
    icon: "ph-chart-line-up",
    pages: ["dashboard", "activity", "logs"],
  },
  {
    id: "models",
    labelKey: "admin:nav.groups.models",
    icon: "ph-cpu",
    pages: [
      "inference",
      "compression",
      "prompts",
      "vision",
      "voice",
      "images",
      "mcp",
      "secrets",
      "sandbox-agents",
      "routines",
    ],
  },
  {
    id: "access",
    labelKey: "admin:nav.groups.access",
    icon: "ph-users",
    pages: ["accounts", "groups", "rights", "sessions", "oidc", "https"],
  },
  {
    id: "sandbox",
    labelKey: "admin:nav.groups.sandbox",
    icon: "ph-cube",
    pages: ["sandbox-limits", "sandbox-network", "sandbox-toolhosts", "sandbox-containers"],
  },
  {
    id: "system",
    labelKey: "admin:nav.groups.system",
    icon: "ph-hard-drives",
    pages: ["instance", "appearance", "data", "audit-logging", "upkeep"],
  },
]);

const normalize = (text: string): string => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Label of the group that files a page in the expanded tree, or "" if it is not there. */
export function expandedGroupLabel(idPage: string): string {
  const group = EXPANDED_TREE.find((g) => g.pages.includes(idPage));
  return group ? t(group.labelKey) : "";
}

interface DisplayedGroup extends GroupTree {
  readonly pagesVisibles: readonly PageAdmin[];
  /** Page to the tab that made the page found (tab label alone at stake): opening it leads to that tab. */
  readonly foundTab: Readonly<Record<string, string>>;
}

/** Groups to display: pages allowed to the role, filtered by the page label, one of its keywords, one of its tabs or one of its settings; a group without page disappears. */
export function filterTree(
  pages: Readonly<Record<string, PageAdmin>>,
  admin: boolean,
  request: string,
): DisplayedGroup[] {
  const q = normalize(request.trim());
  const settingsPerPage = new Map<string, string>();
  if (q) {
    for (const c of ADMIN_FIELDS) {
      settingsPerPage.set(c.page, `${settingsPerPage.get(c.page) ?? ""} ${normalize(fieldLabel(c))}`);
    }
  }
  const output: DisplayedGroup[] = [];
  for (const g of EXPANDED_TREE) {
    const visibles: PageAdmin[] = [];
    const foundTab: Record<string, string> = {};
    for (const id of g.pages) {
      const page = pages[id];
      if (!page || (page.role === "admin" && !admin)) continue;
      if (q) {
        const perPage =
          normalize(t(page.labelKey)).includes(q) ||
          (page.keywordsKey !== null && normalize(t(page.keywordsKey)).includes(q)) ||
          (settingsPerPage.get(id) ?? "").includes(q);
        const tab = page.tabs.find(
          (o) => (o.role !== "admin" || admin) && normalize(t(o.labelKey)).includes(q),
        );
        if (!perPage && !tab) continue;
        if (!perPage && tab) foundTab[id] = tab.id;
      }
      visibles.push(page);
    }
    if (visibles.length) output.push({ ...g, pagesVisibles: visibles, foundTab });
  }
  return output;
}
