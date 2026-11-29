// SPDX-License-Identifier: MIT
/** apps/core/src/mode.ts — `APP_MODE`: main serves the application, admin the console; separated at mount time. */
import type { Journal } from "./journal";

export type ModeApp = "main" | "admin";

/** Missing or invalid ⇒ `main`, never `admin`: the console never opens by omission. */
export function resoudreModeApp(brut: string | undefined, journal?: Journal): ModeApp {
  const mode = (brut ?? "").trim().toLowerCase();
  if (!mode) return "main";
  if (mode === "main" || mode === "admin") return mode;
  journal?.warn(`APP_MODE='${brut}' invalide ou non pris en charge (main ou admin) — repli sur 'main'`);
  return "main";
}
