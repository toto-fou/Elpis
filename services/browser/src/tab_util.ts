// SPDX-License-Identifier: MIT
import { noteFailure } from "./best-effort.ts";
/** services/browser/src/tab_util.ts — tabs of a session: announcement of those that the page opened or closed, reminder of the active one (pure, without Playwright). */

/** What the functions read of a tab (Playwright's Page). */
export interface OngletUrl {
  url(): string;
}

/** Tab opened by the page and announced in the reply. */
interface OngletAnnonce {
  index: number;
  url: string;
  active: boolean;
}

/** Tab closed by the page, noted by the service. */
export interface OngletFerme {
  index: number;
  url: string;
}

/** Fields that announce tabs, joined to a reply. */
export interface AnnonceOnglets {
  opened_tab?: OngletAnnonce & { note?: string; switch_with?: string };
  opened_tabs?: OngletAnnonce[];
  closed_tab?: OngletFerme & { active: number };
  active_tab?: number;
  total_tabs?: number;
  tab_hint?: string;
}

// Address of a tab, '' when it is closed.
export function urlOnglet(page: OngletUrl): string {
  try {
    return page.url();
  } catch (e) {
    noteFailure("tab_util.urlOnglet", e);
    return "";
  }
}

// Active tab and number of tabs of the session.
export function etatOnglets<P>(tabs: readonly P[], page: P): { active: number; total_tabs: number } {
  return { active: tabs.indexOf(page), total_tabs: tabs.length };
}

// Tabs that the page opened or closed since the last reply, joined to the result; on an error the active tab is told apart (tab_hint) when there are several.
export function joindreOnglets<T extends AnnonceOnglets, P extends OngletUrl>(
  payload: T,
  {
    tabs,
    page,
    ouverts = [],
    fermes = [],
    erreur = false,
  }: {
    tabs: readonly P[];
    page: P;
    ouverts?: readonly P[];
    fermes?: readonly OngletFerme[];
    erreur?: boolean;
  },
): T {
  const actif = tabs.indexOf(page);
  const annonces = ouverts
    .filter((p) => tabs.includes(p))
    .map((p): OngletAnnonce => ({
      index: tabs.indexOf(p),
      url: urlOnglet(p),
      active: p === page,
    }));
  if (annonces.length) {
    const dernier = annonces[annonces.length - 1] as OngletAnnonce;
    payload.opened_tab = dernier.active
      ? dernier
      : {
          ...dernier,
          note: `The page opened a new tab (index ${dernier.index}); actions still run on tab index ${actif}.`,
          switch_with: `pw_page(action="tab_switch", index=${dernier.index})`,
        };
    if (annonces.length > 1) payload.opened_tabs = annonces;
  }
  if (fermes.length) payload.closed_tab = { ...(fermes[fermes.length - 1] as OngletFerme), active: actif };
  if (erreur && tabs.length > 1) {
    payload.active_tab = actif;
    payload.total_tabs = tabs.length;
    payload.tab_hint =
      `Actions run on tab index ${actif} of ${tabs.length} tabs (${urlOnglet(page)}): ` +
      'pw_page(action="tabs") lists them, pw_page(action="tab_switch", index=N) switches.';
  }
  return payload;
}
