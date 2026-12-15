// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/first-send.ts — first send of a conversation: the composer slides from the middle to the bottom (FLIP on transform) and the welcome fades out, without delaying or moving the layout. */
import { nextTick } from "vue";

import { reducedMotion } from "../../../utils/dom";
import { log } from "../../../platform/log";

function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

// Frozen copy of the welcome, placed at the same spot in the page: the real one leaves the thread when the first message renders.
function freeze(welcome: HTMLElement, page: HTMLElement): HTMLElement {
  const r = welcome.getBoundingClientRect();
  const p = page.getBoundingClientRect();
  const copy = welcome.cloneNode(true) as HTMLElement;
  const canvases = welcome.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((c, i) => {
    const source = canvases[i];
    if (source && source.width && source.height) c.getContext("2d")?.drawImage(source, 0, 0);
  });
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, {
    position: "absolute",
    left: `${r.left - p.left}px`,
    top: `${r.top - p.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    minHeight: "0",
    margin: "0",
    zIndex: "20",
    pointerEvents: "none",
  });
  return copy;
}

/** Call before the render that places the first message: measures the composer, freezes the welcome, then animates the gap. */
export function slideOnFirstSend(band: HTMLElement | null, page: HTMLElement | null): void {
  if (!band || !page) return;
  const before = band.getBoundingClientRect().top;
  const welcome = page.querySelector<HTMLElement>(".elpis-welcome");
  const copy = welcome ? freeze(welcome, page) : null;
  void nextTick(() => {
    const reduced = reducedMotion();
    const duration = parseFloat(token("--duree", "200"));
    const fade = {
      duration: reduced ? Math.min(duration, 150) : duration,
      easing: token("--courbe-fondu", "ease-out"),
    };
    if (copy) {
      page.appendChild(copy);
      const anim = copy.animate([{ opacity: 1 }, { opacity: 0 }], { ...fade, fill: "forwards" });
      void anim.finished
        .catch((err: unknown) => log.debug("[chat] fade animation cancelled", err))
        .finally(() => copy.remove());
    }
    const gap = before - band.getBoundingClientRect().top;
    if (!gap) return;
    if (reduced) band.animate([{ opacity: 0 }, { opacity: 1 }], fade);
    else
      band.animate([{ transform: `translateY(${gap}px)` }, { transform: "none" }], {
        duration: parseFloat(token("--duree-longue", "260")),
        easing: token("--courbe-entree", "ease-out"),
      });
  });
}
