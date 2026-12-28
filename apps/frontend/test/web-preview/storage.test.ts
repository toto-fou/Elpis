// SPDX-License-Identifier: MIT
/** apps/frontend/test/web-preview/storage.test.ts — storages and cookies of a previewed application, which has no origin to keep them itself. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { keepCookies, keepStorages } from "../../src/features/web-preview/storage";

const PLACES = ["localStorage", "sessionStorage", "name"] as const;
const real = PLACES.map((name) => [name, Object.getOwnPropertyDescriptor(window, name)] as const);
let slot = "";

beforeEach(() => {
  vi.useFakeTimers();
  slot = "";
  Object.defineProperty(window, "name", {
    get: () => slot,
    set: (v: string) => (slot = v),
    configurable: true,
  });
});
afterEach(() => {
  vi.useRealTimers();
  for (const [name, descriptor] of real) {
    Reflect.deleteProperty(window, name);
    if (descriptor !== undefined) Object.defineProperty(window, name, descriptor);
  }
  Reflect.deleteProperty(document, "cookie");
});

/** The next page of the same frame. */
function nextPage(saved: (kept: string) => void = () => undefined): void {
  const kept = slot;
  Object.defineProperty(window, "name", {
    get: () => slot,
    set: (v: string) => (slot = v),
    configurable: true,
  });
  slot = kept;
  keepStorages(saved);
}

it("behaves as a storage, for each of its two names", () => {
  keepStorages(() => undefined);
  localStorage.setItem("a", "1");
  localStorage["b"] = 2 as unknown as string;
  sessionStorage.setItem("a", "other");
  expect([
    localStorage.length,
    localStorage.getItem("a"),
    localStorage["b"],
    localStorage.getItem("c"),
  ]).toEqual([2, "1", "2", null]);
  expect([Object.keys(localStorage), "a" in localStorage, localStorage.key(1), localStorage.key(5)]).toEqual([
    ["a", "b"],
    true,
    "b",
    null,
  ]);
  delete localStorage["a"];
  localStorage.setItem("getItem", "x");
  localStorage.setItem("__proto__", "y");
  expect([
    localStorage.getItem("a"),
    localStorage.getItem("getItem"),
    localStorage.getItem("__proto__"),
  ]).toEqual([null, "x", "y"]);
  localStorage.clear();
  expect([localStorage.length, sessionStorage.getItem("a")]).toEqual([0, "other"]);
});

it("follows the frame from page to page, with the name the application gave it", async () => {
  const saved = vi.fn();
  keepStorages(saved);
  window.name = "mine";
  localStorage.setItem("a", "1");
  await Promise.resolve();
  expect(saved.mock.calls).toEqual([[""]]);
  saved.mockClear();
  vi.advanceTimersByTime(300);
  expect(saved.mock.calls).toEqual([[slot]]);
  const next = vi.fn();
  nextPage(next);
  expect([window.name, localStorage.getItem("a")]).toEqual(["mine", "1"]);
  // What the former page wrote just before it was left is told again.
  expect(next.mock.calls).toEqual([[slot]]);
});

it("a new frame asks for what was kept, and waits for it only a moment", async () => {
  const saved = vi.fn();
  slot = "content";
  const { ready, text } = keepStorages(saved);
  expect([saved.mock.calls, window.name]).toEqual([[[""]], "content"]);
  const kept = JSON.stringify({ localStorage: { a: "1" }, sessionStorage: {}, name: "other" });
  // A frame of the page is not the page around it.
  const stranger = document.body.appendChild(document.createElement("iframe")).contentWindow;
  for (const source of [stranger, window])
    window.dispatchEvent(
      new MessageEvent("message", { data: source === window ? kept : '{"localStorage":{"a":"2"}}', source }),
    );
  await ready;
  expect([localStorage.getItem("a"), window.name, text()]).toEqual([
    "1",
    "content",
    kept.replace("other", "content"),
  ]);
  const alone = keepStorages(() => undefined);
  vi.advanceTimersByTime(10_000);
  await alone.ready;
  expect(localStorage.length).toBe(0);
});

it("refuses what goes over its size, as a browser does, and keeps the rest", () => {
  keepStorages(() => undefined);
  localStorage.setItem("a", "x".repeat(900_000));
  expect(() => sessionStorage.setItem("b", "x".repeat(200_000))).toThrow(/full/u);
  localStorage.removeItem("a");
  sessionStorage.setItem("b", "x".repeat(200_000));
  expect(sessionStorage.getItem("b")).toHaveLength(200_000);
});

it.each([
  ["", ""],
  ["not json", "not json"],
  ["null", "null"],
  ["[]", "[]"],
  ['{"localStorage":[1],"sessionStorage":{"a":1,"b":"2"},"name":3}', ""],
])("starts from any name of the frame: %s", (given, name) => {
  slot = given;
  keepStorages(() => undefined);
  expect([localStorage.length, sessionStorage.getItem("a"), window.name]).toEqual([0, null, name]);
});

it("cookies are read and written at Elpis, for the page shown", () => {
  const sent: unknown[][] = [];
  let status = 200;
  class Asked {
    status = 0;
    responseText = "";
    open(...o: unknown[]): void {
      sent.push(o);
    }
    send(line?: string) {
      if (status === 0) throw new DOMException("left", "NetworkError");
      sent.push([line]);
      this.status = status;
      this.responseText = "theme=dark";
    }
  }
  vi.stubGlobal("XMLHttpRequest", Asked);
  keepCookies("/webview/ID");
  // A library that reads the cookies each time something is asked.
  const { open } = Asked.prototype;
  Asked.prototype.open = function (...o) {
    open.call(this, ...o, document.cookie);
  };
  expect(document.cookie).toBe("theme=dark");
  document.cookie = "a=1";
  const address = `${location.origin}/webview/ID?${location.pathname}`;
  expect(sent).toEqual([["GET", address, false], [undefined], ["POST", address, false], ["a=1"]]);
  status = 404;
  expect(document.cookie).toBe("");
  status = 0;
  expect(document.cookie).toBe("");
  vi.unstubAllGlobals();
});
