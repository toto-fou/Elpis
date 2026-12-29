// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/secrets/presentation.ts — what the Settings list and the console table of secrets share: last use in plain words, sites folded beyond three, break points of a host, armed delete announced, focus around a panel. */
import type { Secret } from "@elpis/contracts";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Ref } from "vue";

import { serverNowSeconds } from "../../platform/clock";
import { formatDateTime } from "../../platform/format";
import { t } from "../../platform/i18n";
import { lastUsage, scopeText } from "./format";
import { useSecrets } from "./manager";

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

interface Neighbours {
  next?: number;
  previous?: number;
}

/** Rows of the mounted list: `outside` hears the clicks of the page, `restoreFocus` gives the focus back once a panel closes. */
export function useSecretRows(
  root: Readonly<Ref<HTMLElement | null>>,
  outside: (e: Event) => void,
  restoreFocus: (id: number, around: Neighbours, action?: string) => void,
) {
  const g = useSecrets();
  onMounted(() => document.addEventListener("pointerdown", outside, true));
  onBeforeUnmount(() => {
    document.removeEventListener("pointerdown", outside, true);
    g.resetView();
  });

  // Delete armed: announced to screen readers.
  const announcement = computed(() => {
    const s = g.secrets.find((x) => x.id === g.confirming);
    return s ? t("secrets:list.confirm_announce", { name: s.name }) : "";
  });

  /** Neighbouring rows of a row, read before the DOM update (a removed row is no longer there after). */
  function neighbours(id: number): Neighbours {
    const ids = [...(root.value?.querySelectorAll<HTMLElement>("[data-secret-id]") ?? [])].map((e) =>
      Number(e.dataset["secretId"]),
    );
    const i = ids.indexOf(id);
    return i < 0 ? {} : { next: ids[i + 1], previous: ids[i - 1] };
  }

  const focusLost = (active: Element | null): boolean => !active || active === document.body;

  // Panel open: focus on its first field or button; closed with focus inside, focus given back to what opened it.
  watch(
    () => g.panel,
    async (p, before) => {
      const active = document.activeElement;
      const withinPanel = focusLost(active) || !!active?.closest("[data-panneau]");
      const around = before ? neighbours(before.id) : {};
      await nextTick();
      if (p)
        root.value
          ?.querySelector<HTMLElement>(
            `[data-panneau="${p.id}"] input, [data-panneau="${p.id}"] button:not(:disabled)`,
          )
          ?.focus();
      else if (before && withinPanel) restoreFocus(before.id, around, before.mode);
    },
  );
  return { announcement, announceId: `secrets-confirmation-${g.scope}`, neighbours, focusLost };
}
