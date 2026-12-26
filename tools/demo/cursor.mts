// SPDX-License-Identifier: MIT
/** tools/demo/cursor.mts — fake cursor visible in the capture, smoothed moves, typing and pauses at a human pace. */
import type { Locator, Page } from "playwright-core";

/** Script put in every page: an arrow that follows the mouse and a halo on click (a driven browser draws none). */
export const CURSOR_SCRIPT = `
addEventListener("focusin", (e) => { if (e.target && "spellcheck" in e.target) e.target.spellcheck = false; }, true);
addEventListener("DOMContentLoaded", () => {
  const c = document.createElement("div");
  c.id = "demo-cursor";
  c.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 2l16 10.5-7 1.3 4.2 7.6-3 1.6-4.2-7.7L4 20z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: "2147483647", pointerEvents: "none",
    transform: "translate(-200px,-200px)", filter: "drop-shadow(0 1px 2px rgba(0,0,0,.35))" });
  document.body.appendChild(c);
  addEventListener("mousemove", (e) => { c.style.transform = "translate(" + (e.clientX - 3) + "px," + (e.clientY - 2) + "px)"; }, true);
  addEventListener("mousedown", (e) => {
    const h = document.createElement("div");
    Object.assign(h.style, { position: "fixed", left: e.clientX - 18 + "px", top: e.clientY - 18 + "px", width: "36px", height: "36px",
      borderRadius: "50%", background: "rgba(99,102,241,.35)", zIndex: "2147483646", pointerEvents: "none",
      transition: "transform .45s ease-out, opacity .45s ease-out", transform: "scale(.3)" });
    document.body.appendChild(h);
    requestAnimationFrame(() => { h.style.transform = "scale(1.4)"; h.style.opacity = "0"; });
    setTimeout(() => h.remove(), 500);
  }, true);
});
`;

let position = { x: 720, y: 450 };

export const pause = (page: Page, ms: number) => page.waitForTimeout(ms);

type Point = { x: number; y: number };

/** Timed path from the current position to `b`: Bézier curve, bell-shaped speed shifted towards the start (quick start, long braking). */
async function travel(page: Page, b: Point, duration: number, curve: number): Promise<void> {
  const a = position;
  const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const c = {
    x: (a.x + b.x) / 2 - ((b.y - a.y) / d) * curve,
    y: (a.y + b.y) / 2 + ((b.x - a.x) / d) * curve,
  };
  const t0 = performance.now();
  for (;;) {
    const t = Math.min(1, (performance.now() - t0) / duration);
    const u = t ** 0.7;
    const s = u * u * u * (10 - 15 * u + 6 * u * u);
    const x = (1 - s) ** 2 * a.x + 2 * (1 - s) * s * c.x + s * s * b.x;
    const y = (1 - s) ** 2 * a.y + 2 * (1 - s) * s * c.y + s * s * b.y;
    await page.mouse.move(x, y);
    position = { x, y };
    if (t >= 1) return;
    await page.waitForTimeout(8);
  }
}

/** Human gesture to (x, y): duration by distance (Fitts's law), slightly curved path, small overshoot corrected. */
export async function moveTo(page: Page, x: number, y: number): Promise<void> {
  const d = Math.hypot(x - position.x, y - position.y);
  if (d < 2) return;
  const overshoot = Math.min(9, d * 0.035);
  const target = { x: x + ((x - position.x) / d) * overshoot, y: y + ((y - position.y) / d) * overshoot };
  await travel(
    page,
    target,
    110 + 95 * Math.log2(1 + d / 25),
    d * (0.05 + Math.random() * 0.07) * (Math.random() < 0.5 ? -1 : 1),
  );
  if (overshoot > 1.5) await travel(page, { x, y }, 90 + Math.random() * 60, 0);
}

/** Slow and steady hover (sweep of a chart), without a gesture. */
export async function sweep(page: Page, x: number, y: number, duration: number): Promise<void> {
  const a = position;
  const t0 = performance.now();
  for (;;) {
    const t = Math.min(1, (performance.now() - t0) / duration);
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    position = { x: a.x + (x - a.x) * e, y: a.y + (y - a.y) * e };
    await page.mouse.move(position.x, position.y);
    if (t >= 1) return;
    await page.waitForTimeout(10);
  }
}

export async function click(page: Page, target: Locator): Promise<void> {
  const b = await target.boundingBox();
  if (!b) throw new Error(`invisible element: ${target.toString()}`);
  await moveTo(page, b.x + Math.min(b.width / 2, 40 + Math.random() * 30), b.y + b.height / 2);
  await pause(page, 90 + Math.random() * 90);
  await page.mouse.down();
  await pause(page, 70);
  await page.mouse.up();
  await pause(page, 160);
}

/** Smooth scroll of `dy` pixels under the cursor. */
export async function scroll(page: Page, dy: number, duration = 900): Promise<void> {
  const steps = Math.max(6, Math.round(duration / 30));
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, dy / steps);
    await page.waitForTimeout(30);
  }
}

/** Typing character by character, a little uneven. */
export async function typeText(page: Page, text: string, ms = 16): Promise<void> {
  for (const c of text) {
    await page.keyboard.type(c);
    await page.waitForTimeout(ms + Math.floor(Math.random() * ms * 0.8) + (c === " " ? ms : 0));
  }
}
