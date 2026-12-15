// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/terminal/xterm.ts — lazy xterm loading and creation of an owned terminal (third-party objects kept out of reactivity). */
import type { FitAddon } from "@xterm/addon-fit";
import type { ITerminalOptions, Terminal } from "@xterm/xterm";
import { markRaw } from "vue";

import type * as Xterm from "./xterm-module";

type ModuleXterm = typeof Xterm;

let loading: Promise<ModuleXterm> | null = null;
let loaded: ModuleXterm | null = null;

/** Imports the chunk once; a failure clears the memo so a retry is possible. */
export function loadXterm(): Promise<ModuleXterm> {
  loading ??= import("./xterm-module").then(
    (m) => {
      loaded = m;
      return m;
    },
    (err: unknown) => {
      loading = null;
      throw err;
    },
  );
  return loading;
}

export interface OwnedTerminal {
  readonly term: Terminal;
  readonly fitAddon: FitAddon;
  /** Releases the terminal and its addon (idempotent). */
  dispose(): void;
}

/** Terminal and fit addon created after `loadXterm()`, marked non-reactive. */
export function createTerminal(options: ITerminalOptions): OwnedTerminal {
  if (!loaded) throw new Error("xterm not loaded");
  const term = markRaw(new loaded.Terminal(options));
  const fitAddon = markRaw(new loaded.FitAddon());
  term.loadAddon(fitAddon);
  let released = false;
  return {
    term,
    fitAddon,
    dispose() {
      if (released) return;
      released = true;
      term.dispose();
    },
  };
}
