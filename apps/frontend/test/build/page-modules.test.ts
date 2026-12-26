// SPDX-License-Identifier: MIT
/** apps/frontend/test/build/page-modules.test.ts — what each page loads: the chat never reaches the console's modules nor reads a text it has not loaded, its rarely used pages stay out of its first files, a button prepares a page that exists. */
import fs from "node:fs";
import path from "node:path";

import { APP_NAMESPACES, CONSOLE_NAMESPACES, NAMESPACES } from "@elpis/i18n";
import { expect, it } from "vitest";

const SRC = path.resolve(import.meta.dirname, "../../src");
const STATIC = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?["'](\.[^"']+)["']/gm;
const ON_DEMAND = /\bimport\(\s*["'](\.[^"']+)["']\s*\)/g;

/** Source files reached from an entry by the given kinds of import, relative to `src/`. */
function reached(entry: string, kinds: readonly RegExp[]): string[] {
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = fs.readFileSync(file, "utf8");
    for (const kind of kinds)
      for (const [, spec = ""] of text.matchAll(kind)) {
        const target = path.resolve(path.dirname(file), spec);
        const found = [target, `${target}.ts`].find((f) => /\.(?:ts|vue)$/.test(f) && fs.existsSync(f));
        if (found) visit(found);
      }
  };
  visit(path.join(SRC, "entries", entry));
  return [...seen].map((f) => path.relative(SRC, f));
}

it("the chat page reaches no module of the console, even on demand", () => {
  const files = reached("main.ts", [STATIC, ON_DEMAND]);
  expect(files).toContain("components/chat/page/ChatPage.vue");
  expect(files.filter((f) => f.includes("/admin/"))).toEqual([]);
});

it("the console page reaches neither the chat nor the editor", () => {
  const files = reached("admin.ts", [STATIC, ON_DEMAND]);
  expect(files).toContain("components/admin/ConsoleShell.vue");
  expect(files.filter((f) => /ChatPage|ChatSidebar|EditorPage/.test(f))).toEqual([]);
});

it.each([
  "components/settings/SettingsModal.vue",
  "components/agents/AgentsPage.vue",
  "components/studio/StudioPage.vue",
])("%s, rarely the first screen, is loaded on demand", (file) => {
  expect(reached("main.ts", [STATIC])).not.toContain(file);
  expect(reached("main.ts", [STATIC, ON_DEMAND])).toContain(file);
});

it.each([
  ["main.ts", APP_NAMESPACES],
  ["admin.ts", CONSOLE_NAMESPACES],
] as const)("every text %s can show is in a namespace that page loads", (entry, loaded) => {
  const missing = reached(entry, [STATIC, ON_DEMAND]).flatMap((file) => {
    const keys = fs.readFileSync(path.join(SRC, file), "utf8").matchAll(/["'`]([a-z]+):[a-z_]+[."'`]/g);
    return [...keys]
      .filter(([, ns]) => NAMESPACES.some((n) => n === ns) && !loaded.some((n) => n === ns))
      .map(([key]) => `${file} ${key}`);
  });
  expect(missing).toEqual([]);
});

it("every button that prepares a page or a panel names one that is registered", () => {
  const texts = reached("main.ts", [STATIC, ON_DEMAND]).map((f) =>
    fs.readFileSync(path.join(SRC, f), "utf8"),
  );
  const all = (pattern: RegExp): string[] =>
    texts.flatMap((t) => [...t.matchAll(pattern)].map(([, x = ""]) => x));
  const [chunks = ""] = all(/const LAZY_IMPORTS = \{([^}]+)\}/g);
  const registered = [
    ...[...chunks.matchAll(/^\s*(\w+):/gm)].map(([, key]) => key),
    ...all(/registerPreloader\("(\w+)"/g),
  ];
  const named = all(/\sdata-precharge="([^"]+)"/g).flatMap((keys) => keys.split(/\s+/));
  expect(named).toContain("settings");
  expect(named.filter((key) => !registered.includes(key))).toEqual([]);
});
