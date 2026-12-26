// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/outside-click.test.ts — a click outside the notifications or the "/" menu closes them; inside, it does not, even if it removes what it lands on. */
import { afterEach, describe, expect, it, vi } from "vitest";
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

/** Listens with the given chat and notifications panel, over a page. */
function listen(html: string, chat: object | undefined, showNotifPanel = ref(false)): void {
  document.body.innerHTML = html;
  const listener = createOutsideClick({
    modules: { chat },
    isMenuOpen: () => false,
    closeMenu: () => undefined,
    showExportMenu: ref(false),
    showNotifPanel,
  } as unknown as Parameters<typeof createOutsideClick>[0]);
  document.addEventListener("click", listener);
  stop = () => document.removeEventListener("click", listener);
}
let stop = (): void => undefined;
afterEach(() => stop());

describe("click outside the / menu", () => {
  it("closes it, except on the menu, the text area or the Send button", () => {
    const slashDismiss = vi.fn();
    const closed = new Proxy(
      { showSlash: ref(true), slashDismiss },
      { get: (o, k) => o[k as keyof typeof o] ?? ref(null) },
    );
    listen(
      '<main></main><div data-slash-level="secret"><p></p></div><button data-send></button><div class="elpis-compose-col"><textarea></textarea><i></i></div>',
      closed,
    );
    for (const inside of ["p", "button", "textarea"]) click(document.querySelector(inside)!);
    expect(slashDismiss).not.toHaveBeenCalled();
    for (const outside of ["main", "i"]) click(document.querySelector(outside)!);
    expect(slashDismiss.mock.calls).toEqual([[true], [true]]);
  });
});

describe("click outside the notifications", () => {
  it("closes them; inside, on a button or on what the click removes, leaves them open", () => {
    const showNotifPanel = ref(true);
    listen("<main></main><div data-notif-pop><p><button></button></p></div>", undefined, showNotifPanel);
    const button = document.querySelector("button")!;
    click(button);
    expect(showNotifPanel.value).toBe(true);
    button.addEventListener("click", () => button.closest("p")!.remove());
    click(button);
    expect([button.isConnected, showNotifPanel.value]).toEqual([false, true]);
    click(document.querySelector("main")!);
    expect(showNotifPanel.value).toBe(false);
  });
});
