// SPDX-License-Identifier: MIT
import { noteFailure } from "./best-effort.ts";
/** services/browser/src/tab_util.ts — tabs of a session: announcement of those that the page opened or closed, reminder of the active one (pure, without Playwright). */

/** What the functions read of a tab (Playwright's Page). */
export interface TabUrl {
  url(): string;
}

/** Tab opened by the page and announced in the reply. */
interface AnnouncedTab {
  index: number;
  url: string;
  active: boolean;
}

/** Tab closed by the page, noted by the service. */
export interface ClosedTab {
  index: number;
  url: string;
}

/** Fields that announce tabs, joined to a reply. */
export interface TabAnnouncement {
  opened_tab?: AnnouncedTab & { note?: string; switch_with?: string };
  opened_tabs?: AnnouncedTab[];
  closed_tab?: ClosedTab & { active: number };
  active_tab?: number;
  total_tabs?: number;
  tab_hint?: string;
}

// Address of a tab, '' when it is closed.
export function tabUrl(page: TabUrl): string {
  try {
    return page.url();
  } catch (e) {
    noteFailure("tab_util.urlOnglet", e);
    return "";
  }
}

// Active tab and number of tabs of the session.
export function tabsState<P>(tabs: readonly P[], page: P): { active: number; total_tabs: number } {
  return { active: tabs.indexOf(page), total_tabs: tabs.length };
}

// Tabs that the page opened or closed since the last reply, joined to the result; on an error the active tab is told apart (tab_hint) when there are several.
export function attachTabs<T extends TabAnnouncement, P extends TabUrl>(
  payload: T,
  {
    tabs,
    page,
    opened = [],
    closed = [],
    error = false,
  }: {
    tabs: readonly P[];
    page: P;
    opened?: readonly P[];
    closed?: readonly ClosedTab[];
    error?: boolean;
  },
): T {
  const active = tabs.indexOf(page);
  const announcements = opened
    .filter((p) => tabs.includes(p))
    .map((p): AnnouncedTab => ({
      index: tabs.indexOf(p),
      url: tabUrl(p),
      active: p === page,
    }));
  if (announcements.length) {
    const last = announcements[announcements.length - 1] as AnnouncedTab;
    payload.opened_tab = last.active
      ? last
      : {
          ...last,
          note: `The page opened a new tab (index ${last.index}); actions still run on tab index ${active}.`,
          switch_with: `pw_page(action="tab_switch", index=${last.index})`,
        };
    if (announcements.length > 1) payload.opened_tabs = announcements;
  }
  if (closed.length) payload.closed_tab = { ...(closed[closed.length - 1] as ClosedTab), active };
  if (error && tabs.length > 1) {
    payload.active_tab = active;
    payload.total_tabs = tabs.length;
    payload.tab_hint =
      `Actions run on tab index ${active} of ${tabs.length} tabs (${tabUrl(page)}): ` +
      'pw_page(action="tabs") lists them, pw_page(action="tab_switch", index=N) switches.';
  }
  return payload;
}
