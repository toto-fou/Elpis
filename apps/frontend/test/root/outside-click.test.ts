// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/outside-click.test.ts — a click outside the notifications closes them; inside, it does not, even if it removes what it lands on. */
import { afterEach, describe, expect, it } from "vitest";
import { ref } from "vue";

import { createOutsideClick } from "../../src/app/root/outside-click";

afterEach(() => {
  document.body.innerHTML = "";
});

/** A click whose path is fixed when it starts, as in browsers (happy-dom follows the page as it changes). */
function click(el: Element): void {
  const path: EventTarget[] = [];
  for (let node: Node | null = el; node; node = node.parentNode) path.push(node);
  const event = new MouseEvent("click", { bubbles: true });
  event.composedPath = () => path;
  el.dispatchEvent(event);
}

describe("click outside the notifications", () => {
  it("closes them; inside, on a button or on what the click removes, leaves them open", () => {
    document.body.innerHTML = "<main></main><div data-notif-pop><p><button></button></p></div>";
    const showNotifPanel = ref(true);
    const listener = createOutsideClick({
      modules: {},
      isMenuOpen: () => false,
      closeMenu: () => undefined,
      showExportMenu: ref(false),
      showNotifPanel,
    } as unknown as Parameters<typeof createOutsideClick>[0]);
    document.addEventListener("click", listener);
    const button = document.querySelector("button")!;
    click(button);
    expect(showNotifPanel.value).toBe(true);
    button.addEventListener("click", () => button.closest("p")!.remove());
    click(button);
    expect([button.isConnected, showNotifPanel.value]).toEqual([false, true]);
    click(document.querySelector("main")!);
    expect(showNotifPanel.value).toBe(false);
    document.removeEventListener("click", listener);
  });
});
