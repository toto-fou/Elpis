// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/dom.ts — small DOM helpers shared by components: motion preference, narrow window, clipboard, opening a thinking block. */
import { reducedMotion } from "../platform/motion.ts";

export { reducedMotion };

/** Window where the side rail is a drawer over the page; no window at all (Node): not narrow. */
export function isNarrow(): boolean {
  const { innerWidth = 1024 }: Partial<Pick<Window, "innerWidth">> = globalThis;
  return innerWidth < 1024;
}

/** Copies to the clipboard, falling back to `execCommand` outside a secure context; throws on failure. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
}

/** When a thinking `<details>` opens: brings it into view and scrolls its `<pre>` to the bottom. */
export function followThinkingOpen(el: HTMLDetailsElement): void {
  if (!el.open) return;
  setTimeout(() => {
    el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "nearest" });
    const pre = el.querySelector("pre");
    if (pre) pre.scrollTop = pre.scrollHeight;
  }, 60);
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : "";
}
