// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/framed-keyboard.ts — Firefox lets a framed page take the keyboard from the page around it: Elpis takes it back, unless the person went to the frame. */

const JUST_NOW_MS = 500;
/** A page that takes the keyboard this many times in this time does it on purpose. */
const MAX_TAKEN = 3;
const TAKEN_MS = 3000;

/** Out of sight, a frame takes nothing: until the pointer comes over its place. */
function hide(frame: HTMLIFrameElement): void {
  frame.style.visibility = "hidden";
  const onMove = ({ clientX, clientY }: PointerEvent): void => {
    const { left, right, top, bottom } = frame.getBoundingClientRect();
    if (clientX < left || clientX > right || clientY < top || clientY > bottom) return;
    frame.style.visibility = "";
    document.removeEventListener("pointermove", onMove);
  };
  document.addEventListener("pointermove", onMove);
}

export function keepKeyboard(): void {
  let own: HTMLElement | null = null;
  let tabbed = 0;
  let typed = 0;
  let taken: number[] = [];

  document.addEventListener("focusin", ({ target }) => {
    if (target instanceof HTMLElement && !(target instanceof HTMLIFrameElement)) own = target;
  });
  document.addEventListener(
    "keydown",
    ({ key }) => {
      if (key === "Tab") tabbed = Date.now();
      else typed = Date.now();
    },
    true,
  );
  function takeBack(): void {
    const frame = document.activeElement;
    const now = Date.now();
    if (!(frame instanceof HTMLIFrameElement) || now - tabbed < JUST_NOW_MS) return;
    // A finger leaves no trace here.
    const isClicked = frame.matches(":hover") || matchMedia("(pointer: coarse)").matches;
    if (isClicked && now - typed > JUST_NOW_MS) return;
    if (own?.isConnected) own.focus();
    else frame.blur();
    taken = [...taken.filter((t) => now - t < TAKEN_MS), now];
    if (taken.length >= MAX_TAKEN) hide(frame);
  }
  // A turn later, the browser says which frame has the keyboard.
  window.addEventListener("blur", () => setTimeout(takeBack));
}
