// SPDX-License-Identifier: MIT
/** apps/core/test/context/token-counting.test.ts — invariant 3: the lint refused a /tokenize or /apply-template request (absolute path or relative URL) outside context/tokens.ts, and a chars/token ratio defined again outside @elpis/config; a message that quotes /tokenize passes. */
import { readFileSync } from "node:fs";
import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const eslint = new ESLint({ cwd: ROOT });

/** Messages of the rule for `file` once `added` is appended, cut to their prefix (`invariant 3`). */
async function refusals(file: string, added: string): Promise<string[]> {
  const full = path.join(ROOT, file);
  const [r] = await eslint.lintText(`${readFileSync(full, "utf8")}\n${added}\n`, { filePath: full });
  return (r?.messages ?? [])
    .filter((m) => m.ruleId === "no-restricted-syntax")
    .map((m) => m.message.split(":")[0] ?? "");
}

describe("invariant 3: a single module counts tokens", { timeout: 120_000 }, () => {
  it("request to the engine: refused outside the counter, allowed inside; a log message is accepted", async () => {
    const request = 'export const _probe = ["/tokenize", `${"http://x"}/apply-template`];';
    expect(await refusals("apps/core/src/llm/cible.ts", request)).toEqual(["invariant 3", "invariant 3"]);
    expect(await refusals("packages/config/src/contexte.ts", request)).toEqual([
      "invariant 3",
      "invariant 3",
    ]);
    expect(await refusals("apps/core/src/context/tokens.ts", request)).toEqual([]);
    expect(
      await refusals(
        "apps/core/src/llm/cible.ts",
        'export const _note = "/tokenize unavailable: estimated instead";',
      ),
    ).toEqual([]);
  });

  it('URL relative to the engine (new URL("tokenize", base)): refused outside the counter; another file of the same name passes', async () => {
    const url =
      'export const _u = (b: string) => [new URL("tokenize", b), new URL(`./apply-template?x=${b}`, b)];';
    expect(await refusals("apps/core/src/llm/cible.ts", url)).toEqual(["invariant 3", "invariant 3"]);
    expect(await refusals("apps/core/src/context/tokens.ts", url)).toEqual([]);
    expect(
      await refusals(
        "apps/core/src/llm/cible.ts",
        'export const _v = (b: string) => new URL("tokenizer.json", b);',
      ),
    ).toEqual([]);
  });

  it("relative or prefixed engine path, URL built by concatenation or URL.parse: refused; text with spaces or bare name outside a URL: accepted", async () => {
    const refused = [
      'export const _a = ["../tokenize", "/v1/tokenize", "http://h:8080/v1/detokenize?x=1"];',
      'export const _b = (b: string) => [new URL(`${b}tokenize`), new URL(b + "apply-template"), URL.parse("tokenize", b), new globalThis.URL("detokenize", b)];',
    ].join("\n");
    expect(await refusals("apps/core/src/llm/cible.ts", refused)).toEqual(Array(7).fill("invariant 3"));
    expect(await refusals("apps/core/src/context/tokens.ts", refused)).toEqual([]);
    expect(
      await refusals(
        "apps/core/src/llm/cible.ts",
        'export const _c = ["fallback: /tokenize unavailable", "tokenize", "./tokenize-guide", "apply-templates"];',
      ),
    ).toEqual([]);
  });

  it("chars/token ratio defined again: refused everywhere, counter included", async () => {
    expect(
      await refusals("apps/toolhost/src/mcp/shell/budget.ts", "export const CHARS_PER_TOKEN_SHELL = 4;"),
    ).toEqual(["invariant 3"]);
    expect(await refusals("apps/core/src/context/tokens.ts", "export const TOKENS_PER_CHAR = 0.3;")).toEqual([
      "invariant 3",
    ]);
    expect(await refusals("apps/core/src/llm/cible.ts", "export const charsPerToken = 4;")).toEqual([
      "invariant 3",
    ]);
  });
});
