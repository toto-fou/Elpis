// SPDX-License-Identifier: MIT
/** apps/frontend/test/platform/framed-keyboard.test.ts — keyboard taken by a framed page: given back to what the person was typing in, left to a frame they went to. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { keepKeyboard } from "../../src/platform/framed-keyboard";

let field: HTMLInputElement;
let frame: HTMLIFrameElement;
let isOver = false;

beforeAll(() => {
  // One clock for all: the guard remembers when each key was pressed.
  vi.useFakeTimers();
  keepKeyboard();
});
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  document.body.innerHTML = "<input><iframe></iframe>";
  field = document.querySelector("input")!;
  frame = document.querySelector("iframe")!;
  isOver = false;
  vi.spyOn(frame, "matches").mockImplementation(() => isOver);
  field.focus();
  vi.advanceTimersByTime(10_000);
});
afterEach(() => vi.restoreAllMocks());

/** The page inside asks for the keyboard; tells who has it then. */
function take(): Element | null {
  field.blur();
  vi.spyOn(document, "activeElement", "get").mockReturnValueOnce(frame);
  window.dispatchEvent(new Event("blur"));
  vi.advanceTimersByTime(0);
  return document.activeElement;
}
const press = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key }));

it("a page that asks for the keyboard does not take it from Elpis", () => {
  expect(take()).toBe(field);
});

it("a click in the frame, or the Tab key, gives it", () => {
  isOver = true;
  expect(take()).not.toBe(field);
  isOver = false;
  press("Tab");
  expect(take()).not.toBe(field);
});

it("while the person types in Elpis, the pointer left over the frame is not a click", () => {
  isOver = true;
  press("a");
  expect(take()).toBe(field);
});

it("a page that insists is out of sight, until the pointer comes back over it", () => {
  vi.spyOn(frame, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 50, 50));
  take();
  take();
  expect(frame.style.visibility).toBe("");
  take();
  expect(frame.style.visibility).toBe("hidden");
  const move = (clientX: number) =>
    document.dispatchEvent(new MouseEvent("pointermove", { clientX, clientY: 5 }));
  move(20);
  expect(frame.style.visibility).toBe("hidden");
  move(120);
  expect(frame.style.visibility).toBe("");
});
