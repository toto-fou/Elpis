// SPDX-License-Identifier: MIT
/** apps/toolhost/src/self-check.ts — `main.mjs --natif` (for `elpis doctor`): what the bundle carries beside it, tried once: a PTY, a SQLite database in memory, a document written by a thread of the Office engine. */
import { createRequire } from "node:module";

import { Notes } from "@elpis/office";

import { engine, NOWHERE } from "./office/engine/pool";
import { chargerNodePty } from "./terminal/pty";

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Opens a PTY; gives the exit code of its shell. */
const ptyCode = (): Promise<number> =>
  new Promise((done) => {
    const options = { cols: 80, rows: 24, env: { PATH: "/usr/bin:/bin" } };
    chargerNodePty()
      .spawn("/bin/sh", ["-c", "exit 0"], options)
      .onExit(({ exitCode }) => done(exitCode));
  });

async function writeDocument(): Promise<void> {
  const signal = AbortSignal.timeout(20_000);
  await engine.run(
    { tool: "docx_create", given: { content: "Text." }, plain: true, charts: "" },
    { account: "", workspace: NOWHERE, notes: new Notes(), signal },
  );
  engine.close();
}

/** 0 when all of it works, else 1 with the reason. */
export async function checkBundle(print: (line: string) => void): Promise<number> {
  const target = `${process.platform}-${process.arch}`;
  try {
    const load = createRequire(import.meta.url);
    const code = await ptyCode();
    if (code !== 0) throw new Error(`PTY de contrôle sorti en ${code}`);
    const Database = load("better-sqlite3") as new (file: string) => {
      prepare(sql: string): { get(): unknown };
      close(): void;
    };
    const db = new Database(":memory:");
    const sqlite = (db.prepare("SELECT sqlite_version() AS v").get() as { v: string }).v;
    db.close();
    const version = (name: string): string => (load(`${name}/package.json`) as { version: string }).version;
    print(
      `node-pty ${version("node-pty")}, better-sqlite3 ${version("better-sqlite3")}, SQLite ${sqlite} (${target}, Node ${process.version})`,
    );
  } catch (e) {
    print(`module natif inutilisable pour ${target} : ${message(e)}`);
    return 1;
  }
  try {
    await writeDocument();
    return 0;
  } catch (e) {
    print(`moteur Office inutilisable : ${message(e)}`);
    return 1;
  }
}
