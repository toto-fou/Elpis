// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/secrets/presentation.ts — what a secret row shows, for the Settings list and the console table: last use in plain words, sites folded beyond three, break points of a host. */
import type { Secret } from "@elpis/contracts";
import { ref } from "vue";

import { serverNowSeconds } from "../../platform/clock";
import { formatDateTime } from "../../platform/format";
import { t } from "../../platform/i18n";
import { lastUsage, scopeText } from "./format";

/** Sites shown at once; beyond, the list unfolds. */
const VISIBLE_SITES = 3;

export const usageInfo = (s: Secret): string =>
  s.last_used_at
    ? formatDateTime(s.last_used_at * 1000, { dateStyle: "short", timeStyle: "short" })
    : t("secrets:usage.never");

/** Tooltip of the name: everything the row sums up. */
export const nameInfo = (s: Secret): string =>
  `${s.name}\nuser=${s.username ?? "—"} · tls=${s.policy.tls} · version ${s.version}\n${t("secrets:usage.info", { count: s.use_count, last: usageInfo(s) })}`;

export const usageCount = (s: Secret): string => t("secrets:usage.count", { count: s.use_count });

/** Last use in plain words: "2 min ago", "just now", "never". */
export function whenUsed(s: Secret): string {
  if (!s.last_used_at) return t("secrets:usage.never_short");
  const duration = lastUsage(s.last_used_at, serverNowSeconds());
  return duration.startsWith("<") ? t("secrets:usage.just_now") : t("secrets:usage.ago", { duration });
}

/** Pieces of a host or an identifier a line may break between: after a dot, an at-sign or a slash, before a port. */
export const hostPieces = (text: string): string[] => text.split(/(?<=[.@/])|(?=:)/u);

/** Scheme of a site (`https://`) and the rest: the host reads first. */
export function siteParts(site: string): [string, string] {
  const i = site.indexOf("://");
  return i < 0 ? ["", site] : [site.slice(0, i + 3), site.slice(i + 3)];
}

/** Sites of a secret, folded when many: the ones to show, how many remain, and the toggle. */
export function collapsibleSites() {
  const expanded = ref<ReadonlySet<number>>(new Set());
  const collapsible = (s: Secret): boolean => scopeText(s).length > VISIBLE_SITES + 1;
  function shownSites(s: Secret): string[] {
    const all = scopeText(s);
    return expanded.value.has(s.id) || !collapsible(s) ? all : all.slice(0, VISIBLE_SITES);
  }
  const hiddenCount = (s: Secret): number => scopeText(s).length - shownSites(s).length;
  function toggleSites(id: number): void {
    const next = new Set(expanded.value);
    if (!next.delete(id)) next.add(id);
    expanded.value = next;
  }
  return { expanded, collapsible, shownSites, hiddenCount, toggleSites };
}
