// SPDX-License-Identifier: MIT
import { noteFailure, tolerated } from "./best-effort.ts";
/** services/browser/src/geste_util.ts — navigation started by a gesture (click, Enter): followed to its landing page, within a bound. */

/** Request that the follow-up reads (Playwright's Request). */
interface RequeteSuivie {
  isNavigationRequest(): boolean;
  frame(): unknown;
}

/** Response that the follow-up reads (Playwright's Response). */
interface ReponseSuivie {
  request(): RequeteSuivie;
}

/** Listener of a page event, parameters compared both ways (as methods are), so that Playwright's Page is accepted. */
type Ecouteur = { ecouter(...args: unknown[]): void }["ecouter"];

/** What the follow-up reads of a page (Playwright's Page). */
interface PageSuivie {
  mainFrame(): unknown;
  url(): string;
  on(evenement: string, ecouteur: Ecouteur): unknown;
  off(evenement: string, ecouteur: Ecouteur): unknown;
  waitForLoadState(etat: "domcontentloaded", options: { timeout: number }): Promise<unknown>;
}

/** Followed navigation: addresses before and after, `loading` when the page still loads. */
interface NavGeste {
  url_before: string;
  url: string;
  loading?: true;
}

/** Wait for the navigation of a gesture, and its cancellation. */
type SuiviNavigation = ((options?: { limite?: number }) => Promise<NavGeste | null>) & {
  annuler: () => void;
};

interface ChampsNavigation {
  url?: string;
  url_before?: string;
  navigated?: true;
  nav_warning?: string;
}

/** Gestures of /action and /chain that can follow a link or submit a form. */
export const GESTES_NAVIGANTS: ReadonlySet<unknown> = new Set([
  "click",
  "smart_click",
  "dblclick",
  "double_click",
  "press",
]);

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// Armed BEFORE the gesture; the returned function waits for the navigation (started within `graceMs`, arrived within `maxMs` and before `limite`): `{ url_before, url }` when the address changed, `loading: true` when the page still loads, else `null`.
export function suivreNavigation(
  page: PageSuivie,
  { graceMs = 250, maxMs = 10000 }: { graceMs?: number; maxMs?: number } = {},
): SuiviNavigation {
  let principal: unknown, avant: string;
  try {
    principal = page.mainFrame();
    avant = page.url();
  } catch (e) {
    noteFailure("geste_util.suivreNavigation", e);
    return Object.assign(async (): Promise<NavGeste | null> => null, {
      annuler: () => {
        /* nothing to remove */
      },
    });
  }
  let partie = false,
    arrivee = false,
    echec = false,
    repondue = 0;
  const estNavigation = (r: RequeteSuivie): boolean => {
    try {
      return r.isNavigationRequest() && r.frame() === principal;
    } catch (e) {
      noteFailure("geste_util.estNavigation", e);
      return false;
    }
  };
  const surRequete = (r: RequeteSuivie): void => {
    if (estNavigation(r)) partie = true;
  };
  const surReponse = (r: ReponseSuivie): void => {
    if (estNavigation(r.request())) repondue = Date.now();
  };
  const surEchec = (r: RequeteSuivie): void => {
    if (estNavigation(r)) echec = true;
  };
  const surNavigation = (f: unknown): void => {
    if (f === principal) arrivee = true;
  };
  const surFin = (): void => {
    echec = true;
  };
  const ecoutes: [string, Ecouteur][] = [
    ["request", surRequete],
    ["response", surReponse],
    ["requestfailed", surEchec],
    ["framenavigated", surNavigation],
    ["download", surFin],
    ["close", surFin],
  ];
  for (const [ev, f] of ecoutes) page.on(ev, f);
  const annuler = (): void => {
    for (const [ev, f] of ecoutes) page.off(ev, f);
  };
  const attendre = async ({ limite = Infinity }: { limite?: number } = {}): Promise<NavGeste | null> => {
    const t0 = Date.now();
    const fin = Math.max(t0 + Math.min(graceMs, maxMs), Math.min(t0 + maxMs, limite));
    let enCours = false;
    try {
      while (!arrivee && !echec) {
        if (Date.now() >= fin) {
          enCours = partie;
          break;
        }
        if (!partie && Date.now() - t0 >= graceMs) break;
        if (repondue && Date.now() - repondue > 1000) break;
        await dormir(25);
      }
      if (arrivee) {
        const reste = fin - Date.now();
        enCours = !(
          reste > 0 &&
          (await page
            .waitForLoadState("domcontentloaded", { timeout: reste })
            .then(() => true, tolerated("geste_util.waitForLoadState", false)))
        );
      }
    } finally {
      annuler();
    }
    let apres: string;
    try {
      apres = page.url();
    } catch {
      apres = avant;
    }
    if (apres === avant && !enCours) return null;
    return { url_before: avant, url: apres, ...(enCours ? { loading: true } : {}) };
  };
  return Object.assign(attendre, { annuler });
}

/** Reply fields of a gesture that navigated: `url`, `url_before`, `navigated` when the address changed, `nav_warning` when the page still loads. */
export function champsNavigation(nav: NavGeste | null | undefined): ChampsNavigation {
  if (!nav) return {};
  const out: ChampsNavigation = { url: nav.url, url_before: nav.url_before };
  if (nav.url !== nav.url_before) out.navigated = true;
  if (nav.loading)
    out.nav_warning =
      `navigation still loading: ${
        out.navigated
          ? `${nav.url} is not fully loaded yet`
          : "the next page has not arrived yet, the tab still shows the page before"
      }; look at it with ` + "pw_page(action='inspect') before relying on its content.";
  return out;
}
