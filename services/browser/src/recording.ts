// SPDX-License-Identifier: MIT
/** services/browser/src/recording.ts — gestures noted by the recorder (pw_recorder): stable target read on the element, path of the frames, secrets replaced by variables. */
import type { Frame, Locator, Page } from "playwright";

import type { RecordedGesture, Session } from "./context.ts";
import { isLikelyText } from "./locator.ts";
import { describeElement, maskScript, maskSecret, maskUrl, frameSelector } from "./recorder_util.ts";
import type { FieldAttributes } from "./recorder_util.ts";
import { noteFailure, tolerated } from "./best-effort.ts";

// What tells whether a field is secret (type, name, id, labels); `{}` when it can no longer be read.
async function fieldAttributesOf(locator: Locator | null): Promise<FieldAttributes> {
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
export async function framePath(target: Frame | Locator | Page | null | undefined): Promise<string[]> {
  let frame: Frame | null = null;
  if (target && typeof (target as Page).mainFrame === "function") return [];
  if (target && typeof (target as Frame).parentFrame === "function") frame = target as Frame;
  else if (target) {
    const h = await (target as Locator)
      .elementHandle({ timeout: 1000 })
      .catch(tolerated("enregistrement.elementHandle", null));
    if (!h) return [];
    frame = await h.ownerFrame().catch(tolerated("enregistrement.ownerFrame", null));
    await h.dispose().catch(tolerated("enregistrement.dispose"));
  }
  const path: string[] = [];
  try {
    while (frame && frame.parentFrame()) {
      const el = await frame.frameElement();
      path.unshift(await el.evaluate(frameSelector));
      await el.dispose().catch(tolerated("enregistrement.dispose"));
      frame = frame.parentFrame();
    }
  } catch (e) {
    noteFailure("enregistrement.cheminCadres", e);
    return [];
  }
  return path;
}

// No secret kept: a secret field becomes an environment variable at replay; the literals of a script that types and the sensitive parameters of an address are masked.
export async function recordEvent(
  session: Session | undefined,
  evt: RecordedGesture,
  locator: Locator | null = null,
): Promise<void> {
  if (!session || !session._recorder || !session._recorder.recording) return;
  if (locator && !evt.frames) {
    const frames = await framePath(locator);
    if (frames.length) evt = { ...evt, frames };
  }
  // Gesture by `ref` or by a fallback text: the stable selector is read on the element, at the time of the gesture.
  const typed = evt.action === "fill" || evt.action === "type";
  const byText = evt.selector && isLikelyText(evt.selector);
  if (locator && ((evt.ref && !evt.selector) || byText) && !Object.values(evt.locator || {}).some(Boolean)) {
    const l = await locator
      .evaluate(describeElement, null, { timeout: 1000 })
      .catch(tolerated("enregistrement.evaluate", null));
    // The text of a field just filled is the value typed, not a target.
    if (l && !(typed && "text" in l)) evt = { ...evt, locator: l };
  }
  if (typed)
    evt = maskSecret(evt, locator ? await fieldAttributesOf(locator) : {}, session._recorder.variables);
  if (evt.action === "eval") evt = { ...evt, script: maskScript(evt.script).slice(0, 300) };
  const url = maskUrl(evt.url);
  if (url !== evt.url) evt = { ...evt, url, url_masked: true };
  const events = session._recorder.events;
  // Recording started on an open page: its goto opens the script, unless the first gesture is one.
  const departure = session._recorder.departure;
  if (events.length === 0 && departure && evt.action !== "goto") {
    const d = maskUrl(departure);
    events.push({ ts: 0, action: "goto", url: d, ...(d !== departure ? { url_masked: true } : {}) });
  }
  events.push({ ts: Date.now() - session._recorder.start_ts, ...evt });
  if (events.length > 1000) events.shift(); // safety cap
}
