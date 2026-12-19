// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/scrollbars.test.ts — discreet scrollbars: mark of one second after a scroll; CSS rules. */
import path from "node:path";
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHROME_KEY } from "../../src/app/root/domain";
import ChromeApp from "../../src/components/root/AppChrome.vue";
import { demonter, etat, monter } from "../chat/page/montage";
import { readSheet } from "../css/sheet";

afterEach(() => {
  demonter();
  vi.useRealTimers();
});

const chrome = () =>
  etat({
    systemAlert: "",
    announcerText: "",
    announcerAssertive: false,
    toasts: [],
    modalState: { isOpen: false },
    contextMenu: { isOpen: false, x: 0, y: 0, type: "", item: null },
  });

function scrolledZone(): HTMLElement {
  monter(ChromeApp, [[CHROME_KEY as InjectionKey<object>, chrome()]]);
  const zone = document.createElement("div");
  document.body.appendChild(zone);
  zone.dispatchEvent(new Event("scroll"));
  return zone;
}

describe("discreet scrollbars", () => {
  it("the area that scrolls carries .elpis-defile for one second, restarted by each scroll", () => {
    vi.useFakeTimers();
    const zone = scrolledZone();
    expect(zone.classList.contains("elpis-defile")).toBe(true);
    vi.advanceTimersByTime(800);
    zone.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(800);
    expect(zone.classList.contains("elpis-defile")).toBe(true);
    vi.advanceTimersByTime(300);
    expect(zone.classList.contains("elpis-defile")).toBe(false);
  });

  it("CSS rules: transparent at rest, visible on hover, focus and scroll, stable gutter", () => {
    const css = readSheet(path.resolve(__dirname, "../../css/style.css"));
    const block = css.slice(css.indexOf("/* Discreet scrollbars"));
    expect(block).toContain("* { scrollbar-width: thin; scrollbar-color: transparent transparent; }");
    expect(block).toContain(":is(:hover, :focus-within, .elpis-defile)");
    expect(block).toContain("scrollbar-gutter: stable");
    const rules = block.split("\n").filter((l) => l.includes("{"));
    expect(rules.length).toBe(4);
  });
});
