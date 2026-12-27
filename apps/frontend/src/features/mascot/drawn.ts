// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/mascot/drawn.ts — home scene of a mascot drawn in one animated SVG (Olivia): the sheet picks the drawing from the state, this file only times the states. */
import type { HomeScene } from "./home";

export type MascotScene = Pick<HomeScene, "scenario" | "play" | "destroy">;

/** Events that end on their own, a whole number of loops each; the other states hold. */
const EVENT_MS: Readonly<Record<string, number>> = { salut: 5200, reveil: 3600, danse: 6600 };
const ARRIVAL_MS = 1620;
const FADE_MS = 240;

interface DrawnOptions {
  character: string;
  scenario: string;
  animated: boolean;
  intro: boolean;
  onDone: (name: string) => void;
}

export function showDrawn(host: HTMLElement, o: DrawnOptions): MascotScene {
  let current: HTMLElement | null = null;
  let scenario = o.scenario;
  let arriving = o.animated && o.intro;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function show(state?: string): HTMLElement {
    const next = document.createElement("span");
    next.className = "socle-mascotte";
    next.setAttribute("aria-hidden", "true");
    next.dataset.perso = o.character;
    if (state) next.dataset.etat = state;
    const previous = current;
    if (previous) setTimeout(() => previous.remove(), FADE_MS);
    host.append(next);
    return (current = next);
  }

  function play(name: string): void {
    if (arriving && name === scenario) return;
    arriving = false;
    scenario = name;
    clearTimeout(timer);
    if (o.animated) show(name);
    const ms = EVENT_MS[name];
    if (ms) timer = setTimeout(() => o.onDone(name), ms);
  }

  if (!o.animated) show();
  if (arriving) {
    show("elan").classList.add("accueil-arrivee");
    timer = setTimeout(() => {
      arriving = false;
      play(scenario);
    }, ARRIVAL_MS);
  } else play(scenario);

  return {
    get scenario() {
      return scenario;
    },
    play,
    destroy() {
      clearTimeout(timer);
      host.replaceChildren();
    },
  };
}
