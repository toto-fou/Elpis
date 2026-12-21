// SPDX-License-Identifier: MIT
/** services/browser/src/enregistrement.ts — gestures noted by the recorder (pw_recorder): stable target read on the element, path of the frames, secrets replaced by variables. */
import type { Frame, Locator, Page } from "playwright";

import type { GesteEnregistre, Session } from "./contexte.ts";
import { isLikelyText } from "./localisateur.ts";
import { decrireElement, masquerScript, masquerSecret, masquerUrl, selecteurCadre } from "./recorder_util.ts";
import type { AttributsChamp } from "./recorder_util.ts";
import { noteFailure, tolerated } from "./best-effort.ts";

// What tells whether a field is secret (type, name, id, labels); `{}` when it can no longer be read.
async function attributsDuChamp(locator: Locator | null): Promise<AttributsChamp> {
  if (!locator) return {};
  return locator
    .evaluate(
      (el: HTMLInputElement) => ({
        type: el.getAttribute("type") || "",
        name: el.getAttribute("name") || "",
        id: el.id || "",
        autocomplete: el.getAttribute("autocomplete") || "",
        label: el.getAttribute("aria-label") || "",
        placeholder: el.getAttribute("placeholder") || "",
        labels: Array.from(el.labels || [])
          .map((l) => l.textContent || "")
          .join(" "),
      }),
      null,
      { timeout: 1000 },
    )
    .catch(tolerated("enregistrement.evaluate", {}));
}

// Frames of a gesture, from the page to the one of the element: selector of each <iframe> in its parent; [] in the page.
export async function cheminCadres(cible: Frame | Locator | Page | null | undefined): Promise<string[]> {
  let cadre: Frame | null = null;
  if (cible && typeof (cible as Page).mainFrame === "function") return [];
  if (cible && typeof (cible as Frame).parentFrame === "function") cadre = cible as Frame;
  else if (cible) {
    const h = await (cible as Locator)
      .elementHandle({ timeout: 1000 })
      .catch(tolerated("enregistrement.elementHandle", null));
    if (!h) return [];
    cadre = await h.ownerFrame().catch(tolerated("enregistrement.ownerFrame", null));
    await h.dispose().catch(tolerated("enregistrement.dispose"));
  }
  const chemin: string[] = [];
  try {
    while (cadre && cadre.parentFrame()) {
      const el = await cadre.frameElement();
      chemin.unshift(await el.evaluate(selecteurCadre));
      await el.dispose().catch(tolerated("enregistrement.dispose"));
      cadre = cadre.parentFrame();
    }
  } catch (e) {
    noteFailure("enregistrement.cheminCadres", e);
    return [];
  }
  return chemin;
}

// No secret kept: a secret field becomes an environment variable at replay; the literals of a script that types and the sensitive parameters of an address are masked.
export async function recordEvent(
  session: Session | undefined,
  evt: GesteEnregistre,
  locator: Locator | null = null,
): Promise<void> {
  if (!session || !session._recorder || !session._recorder.recording) return;
  if (locator && !evt.frames) {
    const cadres = await cheminCadres(locator);
    if (cadres.length) evt = { ...evt, frames: cadres };
  }
  // Gesture by `ref` or by a fallback text: the stable selector is read on the element, at the time of the gesture.
  const typed = evt.action === "fill" || evt.action === "type";
  const parTexte = evt.selector && isLikelyText(evt.selector);
  if (
    locator &&
    ((evt.ref && !evt.selector) || parTexte) &&
    !Object.values(evt.locator || {}).some(Boolean)
  ) {
    const l = await locator
      .evaluate(decrireElement, null, { timeout: 1000 })
      .catch(tolerated("enregistrement.evaluate", null));
    // The text of a field just filled is the value typed, not a target.
    if (l && !(typed && "text" in l)) evt = { ...evt, locator: l };
  }
  if (typed)
    evt = masquerSecret(evt, locator ? await attributsDuChamp(locator) : {}, session._recorder.variables);
  if (evt.action === "eval") evt = { ...evt, script: masquerScript(evt.script).slice(0, 300) };
  const url = masquerUrl(evt.url);
  if (url !== evt.url) evt = { ...evt, url, url_masked: true };
  const events = session._recorder.events;
  // Recording started on an open page: its goto opens the script, unless the first gesture is one.
  const depart = session._recorder.depart;
  if (events.length === 0 && depart && evt.action !== "goto") {
    const d = masquerUrl(depart);
    events.push({ ts: 0, action: "goto", url: d, ...(d !== depart ? { url_masked: true } : {}) });
  }
  events.push({ ts: Date.now() - session._recorder.start_ts, ...evt });
  if (events.length > 1000) events.shift(); // safety cap
}
