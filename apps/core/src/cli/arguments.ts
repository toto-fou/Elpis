// SPDX-License-Identifier: MIT
/** apps/core/src/cli/arguments.ts — `node:util` `parseArgs` for the operating commands, with the usage and exit-code convention of `./elpis`: bad invocation = usage on stderr and code 2, `-h` = help on stdout and code 0. */
import { parseArgs } from "node:util";
import type { ParseArgsOptionsConfig } from "node:util";

/** Texts of one command: name shown in errors, usage line(s) after "usage: ", full help. */
export interface CommandText {
  readonly prog: string;
  readonly usage: string;
  readonly help: string;
}

/** What a command line that does not run prints, and its exit code. */
export interface Exit {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ParsedLine {
  readonly values: Readonly<Record<string, unknown>>;
  readonly positionals: readonly string[];
}

export const helpExit = (t: CommandText): Exit => ({ code: 0, stdout: t.help, stderr: "" });

export const usageExit = (t: CommandText, message: string): Exit => ({
  code: 2,
  stdout: "",
  stderr: `usage: ${t.usage}\n${t.prog}: error: ${message}\n`,
});

/** `argv` read strictly (unknown option, missing value, flag given a value: `{ error }`); `-h` / `--help` is `values.help`. */
export function parseCommandLine(
  argv: readonly string[],
  options: ParseArgsOptionsConfig,
): ParsedLine | { readonly error: string } {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      options: { help: { type: "boolean", short: "h" }, ...options },
      allowPositionals: true,
      strict: true,
    });
    return { values, positionals };
  } catch (e) {
    if (
      e instanceof Error &&
      "code" in e &&
      typeof e.code === "string" &&
      e.code.startsWith("ERR_PARSE_ARGS_")
    )
      return { error: e.message.split("\n")[0] ?? e.message };
    throw e;
  }
}
