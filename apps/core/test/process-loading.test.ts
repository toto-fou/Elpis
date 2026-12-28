// SPDX-License-Identifier: MIT
/** apps/core/test/process-loading.test.ts — what each process loads: the features of its own list and no other, no console file in the chat, no conversation engine in the console. */
import { readFileSync } from "node:fs";
import path from "node:path";

import { build } from "esbuild";
import { describe, expect, it } from "vitest";

import { MODULES as CONSOLE_MODULES } from "../src/modules-admin";
import { MODULES as CHAT_MODULES } from "../src/modules-main";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const SRC = "apps/core/src/";

/** Files of the core a process loads: the entry point of both, then the module list of its mode. */
async function loadedFiles(mode: "main" | "admin"): Promise<string[]> {
  const { metafile } = await build({
    absWorkingDir: ROOT,
    entryPoints: [`${SRC}main.ts`, `${SRC}modules-${mode}.ts`],
    external: ["./modules-*"],
    packages: "external",
    bundle: true,
    treeShaking: false,
    write: false,
    metafile: true,
    platform: "node",
    format: "esm",
    outdir: "unused",
    logLevel: "silent",
  });
  return Object.keys(metafile.inputs)
    .filter((file) => file.startsWith(SRC))
    .map((file) => file.slice(SRC.length));
}

/** Names of the modules a file declares. */
const declaredIn = (file: string): string[] =>
  [
    ...readFileSync(path.join(ROOT, SRC, file), "utf-8").matchAll(/: CoreModule = \{\s*name: "([^"]+)"/gu),
  ].map((m) => m[1] as string);

describe("what each process loads", () => {
  it.each([
    ["main", CHAT_MODULES],
    ["admin", CONSOLE_MODULES],
  ] as const)("mode %s: the features of its list, and no other", async (mode, modules) => {
    const files = await loadedFiles(mode);
    expect(files.flatMap(declaredIn).sort()).toEqual(modules.map((m) => m.name).sort());
  });

  it("the chat loads no console file, the console no part of the conversation engine", async () => {
    const [chat, adminConsole] = await Promise.all([loadedFiles("main"), loadedFiles("admin")]);
    expect(chat.filter((file) => file.startsWith("admin/"))).toEqual([]);
    const engine = [
      "bureau.ts",
      "chat-engine.ts",
      "context/compresseur.ts",
      "jobs/service.ts",
      "loop/dispatch-outils.ts",
      "routines/scheduler.ts",
      "turn/execution.ts",
    ];
    expect(chat).toEqual(expect.arrayContaining(engine));
    expect(engine.filter((file) => adminConsole.includes(file))).toEqual([]);
  });
});
