// SPDX-License-Identifier: MIT
/** apps/frontend/src/entries/diagnostic.ts — diagnosis entry, loaded before the application: if nothing is mounted after 4 s, the page's error window lists the errors caught, in the page's language (texts written by the server, English otherwise). */
import boot from "../../../../packages/i18n/locales/en/boot.json";
import { log } from "../platform/log";
import "../styles/diagnostic.css";

interface CapturedError {
  msg: string;
  src?: string;
  line?: number;
}

type DiagnosticTexts = typeof boot.diagnostic;

/** Texts the server put in the page (`<!-- @diagnostic-texts -->`); the English ones when the page has none. */
function texts(): DiagnosticTexts {
  const block = document.getElementById("elpis-diagnostic-texts")?.textContent;
  if (!block) return boot.diagnostic;
  try {
    return { ...boot.diagnostic, ...(JSON.parse(block) as Partial<DiagnosticTexts>) };
  } catch (e) {
    log.warn("[diagnostic] texts of the page unreadable: English is shown", e);
    return boot.diagnostic;
  }
}

const errors: CapturedError[] = [];

window.addEventListener("error", (e) => {
  errors.push({ msg: e.message, src: e.filename, line: e.lineno });
});
window.addEventListener("unhandledrejection", (e) => {
  const reason: unknown = e.reason;
  const msg = reason instanceof Error ? reason.message : String(reason ?? texts().unknown_reason);
  errors.push({ msg: "Promise: " + msg });
});

function report(): string {
  const tx = texts();
  const lines = [tx.not_mounted];
  if (errors.length) {
    lines.push("\n" + tx.errors_caught);
    for (const e of errors)
      lines.push("  → " + e.msg + (e.src ? ` (${e.src}:${String(e.line ?? "?")})` : ""));
  } else {
    lines.push("\n" + tx.no_error);
  }
  lines.push("\n" + tx.actions);
  lines.push("  " + tx.action_reload);
  lines.push("  " + tx.action_console);
  lines.push("  " + tx.action_network);
  return lines.join("\n");
}

// Late mount (slow machine): the window goes away as soon as the application finally mounts, capped at 60 s.
setTimeout(() => {
  const app = document.getElementById("app");
  const overlay = document.getElementById("vue-error-overlay");
  if (!app?.hasAttribute("v-cloak") || !overlay) return;
  overlay.classList.add("active");
  const details = document.getElementById("vue-error-details");
  if (details) details.textContent = report();
  let attempts = 0;
  const timer = setInterval(() => {
    if (!app.hasAttribute("v-cloak")) {
      overlay.classList.remove("active");
      clearInterval(timer);
    } else if (++attempts > 120) clearInterval(timer);
  }, 500);
}, 4000);
