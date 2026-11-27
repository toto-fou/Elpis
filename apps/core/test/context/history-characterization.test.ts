// SPDX-License-Identifier: MIT
/** apps/core/test/context/history-characterization.test.ts — how the context code reads a stored history: prompt bytes, suffix signatures, prune keys, kept and dropped messages, one form → outcome table per field. */
import { createHash } from "node:crypto";

import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { getChat } from "../../src/chat/stockage";
import { assembleOperationalContext, foldOperationalBlock } from "../../src/context/assemblage";
import {
  AppelsParId,
  applyPruneMarks,
  argsPruneKey,
  atomicGroups,
  condensePrunedOutput,
  emitCapTokens,
  enforceContextBudget,
  ensureUserAnchor,
  fitContext,
  isEphemeral,
  mergeUserSuffix,
  protectedIndices,
  pruneKey,
  pruneOldVisionFrames,
  sanitizeMessageHistory,
  selectPruneKeys,
  stripInternalKeys,
  taskAnchorIndex,
  truncateHeadTail,
  userSuffixSig,
} from "../../src/context/elagage";
import {
  installerMemoireAx,
  installerProfilReseau,
  installerPromptsCapacites,
} from "../../src/context/ports";
import { corpsJsonSortant } from "../../src/llm/client-http";

vi.mock("../../src/context/tokens", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return {
    ...real,
    // Same double as elagage.test.ts: 4 + code points of a text content, else 54.
    countMessagesTokensPerMsg: async (messages: readonly unknown[]) =>
      messages.map((m) => {
        const c = estDict(m) ? m["content"] : undefined;
        return 4 + (typeof c === "string" ? Array.from(c).length : 50);
      }),
  };
});

let db: BaseDeTest;
let chatNo = 0;

beforeAll(async () => {
  db = ouvrirBaseDeTest("sqlite");
  await initialiserBase(db.base);
  await db.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('u', 's', 'h', 0)",
  );
});
afterAll(async () => {
  await db.fermer();
});

/** Each JSON text decoded by the stored-chat reader (`getChat`); the request body reader decodes histories the same way. */
async function decoded(texts: readonly string[]): Promise<unknown[]> {
  chatNo += 1;
  const id = `c${chatNo}`;
  await db.base.run(
    "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived) VALUES (?, 1, 't', ?, 0, 0)",
    [id, `[${texts.join(", ")}]`],
  );
  const list = (await getChat(db.base, 1, id))?.["messages"];
  if (!Array.isArray(list)) throw new Error("stored messages are not a list");
  return list;
}

/** Bytes the provider request body would carry for `v` (compact, UTF-8, NaN refused), or the error name. */
function show(v: unknown): string {
  if (v === undefined) return "-";
  try {
    return corpsJsonSortant(v).toString("utf-8");
  } catch (e) {
    return `<${e instanceof Error ? e.name : "?"}>`;
  }
}

function attempt(fn: () => unknown): string {
  try {
    return show(fn());
  } catch (e) {
    return `throw:${e instanceof Error ? e.name : "?"}`;
  }
}

async function attemptAsync(fn: () => Promise<unknown>): Promise<string> {
  try {
    return show(await fn());
  } catch (e) {
    return `throw:${e instanceof Error ? e.name : "?"}`;
  }
}

const sha = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Runs of 100 or more of one character written `c×n`, so long fixtures stay readable. */
const collapse = (s: string): string =>
  s.replace(/(.)\1{99,}/gu, (run, c: string) => `${c}×${Array.from(run).length}`);

/** Fixed fragments of the fixtures written short in the outcomes. */
const SHORT: readonly [string, string][] = [
  ["[Old tool output cleared: ", "[cleared: "],
  [" — use session_search to retrieve it]", "]"],
  ['{"role":"user","content":"q"}', "USER"],
  ['"function":{"name":"write_file","arguments":"{\\"path\\": \\"a.txt\\"}"}', '"function":FN'],
];

function brief(parts: readonly unknown[]): string {
  return parts
    .map((p) => (typeof p === "string" ? p : show(p)))
    .map((p) => SHORT.reduce((t, [long, short]) => t.replaceAll(long, short), p))
    .join(" ¦ ");
}

/** Forms grouped by outcome, in the order the forms are listed. */
type Groups = [string[], string][];

function grouped(rows: readonly [string, string][]): Groups {
  const out: Groups = [];
  for (const [label, outcome] of rows) {
    const g = out.find(([, o]) => o === outcome);
    if (g) g[0].push(label);
    else out.push([[label], outcome]);
  }
  return out;
}

function pin(name: string, actual: unknown, expected: unknown): void {
  expect(actual, name).toStrictEqual(expected);
}

function pinTable(name: string, rows: readonly [string, string][], expected: Groups | undefined): void {
  pin(name, grouped(rows), expected);
}

function dict(v: unknown): Dict {
  if (!estDict(v)) throw new Error("not an object");
  return v;
}

function list(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw new Error("not a list");
  return v;
}

/** The forms a stored field may hold, as JSON text; `absent` drops the key. */
const FORMS: readonly [string, string][] = [
  ["absent", ""],
  ["null", "null"],
  ['""', '""'],
  ['"c1"', '"c1"'],
  ["0", "0"],
  ["1", "1"],
  ["7", "7"],
  ["1.0", "1.0"],
  ["0.0", "0.0"],
  ["2^64", "18446744073709551616"],
  ["NaN", "NaN"],
  ["true", "true"],
  ["false", "false"],
  ["[]", "[]"],
  ['["c1"]', '["c1"]'],
  ["{}", "{}"],
  ['{"a": 1}', '{"a": 1}'],
];

/** `template` with `$F` replaced by the form; `absent` removes the member `"key": $F`. */
function withForm(template: string, form: string): string {
  if (form !== "") return template.replaceAll("$F", form);
  return template.replace(/"[^"]*": \$F, /g, "").replace(/, "[^"]*": \$F/g, "");
}

/** One decoded fixture per form, keyed by the form's label. */
async function perForm(template: string): Promise<[string, unknown][]> {
  const values = await decoded(FORMS.map(([, f]) => withForm(template, f)));
  return FORMS.map(([label], i) => [label, values[i]]);
}

const LONG_ARGS = `{\\"path\\": \\"a.txt\\", \\"content\\": \\"${"x".repeat(2100)}\\"}`;
const CALL = (id: string): string =>
  `{"id": ${id}, "type": "function", "function": {"name": "write_file", "arguments": "{\\"path\\": \\"a.txt\\"}"}}`;

function marker(call: unknown, result: unknown): string {
  const calls = new AppelsParId();
  calls.noter(call);
  return calls.marqueur(dict(result));
}

function shortKey(k: string | null): string | null {
  return k === null ? null : k.split("|").slice(0, 3).join("|");
}

describe("call ids", () => {
  it("the same form on the call and on its result", async () => {
    const out: [string, string][] = [];
    const rows = await perForm(
      `[{"role": "user", "content": "q"}, {"role": "assistant", "content": null, "tool_calls": [${CALL("$F")}]}, ` +
        `{"role": "tool", "tool_call_id": $F, "content": "{\\"ok\\": true}"}, ` +
        `{"id": $F, "type": "function", "function": {"name": "write_file", "arguments": "${LONG_ARGS}"}}]`,
    );
    for (const [label, v] of rows) {
      const [user, call, result, longCall] = list(v);
      const h = [user, call, result];
      out.push([
        label,
        brief([
          sanitizeMessageHistory(h).slice(1),
          pruneKey(dict(result)),
          shortKey(argsPruneKey(longCall)),
          atomicGroups(h),
          marker(call, result),
        ]),
      ]);
    }
    pinTable("ids", out, EXPECTED_IDS);
  });

  it("a result id against the call id c1", async () => {
    const out: [string, string][] = [];
    const rows = await perForm(
      `[{"role": "user", "content": "q"}, {"role": "assistant", "content": null, "tool_calls": [${CALL('"c1"')}]}, ` +
        `{"role": "tool", "tool_call_id": $F, "content": "r"}]`,
    );
    for (const [label, v] of rows) {
      const h = list(v);
      out.push([label, brief([sanitizeMessageHistory(h).slice(1), atomicGroups(h), marker(h[1], h[2])])]);
    }
    pinTable("resultIds", out, EXPECTED_RESULT_IDS);
  });
});

describe("tool_calls and its members", () => {
  it("tool_calls of an assistant after a tool result", async () => {
    const out: [string, string][] = [];
    const rows = await perForm(
      `[{"role": "user", "content": "q1"}, {"role": "assistant", "content": null, "tool_calls": [${CALL('"c0"')}]}, ` +
        `{"role": "tool", "tool_call_id": "c0", "content": "out0"}, {"role": "assistant", "tool_calls": $F, "content": "a1"}, ` +
        `{"role": "user", "content": "q2"}, {"role": "assistant", "content": "a2"}, {"role": "user", "content": "q3"}, ` +
        `{"role": "assistant", "content": "a3"}]`,
    );
    const restore = surchargerConfig({ PRUNE_PROTECT_TOKENS: 1, PRUNE_MIN_TOKENS: 1 });
    try {
      for (const [label, v] of rows) {
        const h = list(v);
        const stats: Dict = {};
        const kept = await enforceContextBudget(h, 200, { statsOut: stats, dropFloor: 1 });
        out.push([
          label,
          brief([
            sanitizeMessageHistory(h).slice(3, 4),
            atomicGroups(h),
            await selectPruneKeys(h, { ctxSize: 100_000 }),
            kept.map((m) => h.indexOf(m)),
            stats,
          ]),
        ]);
      }
    } finally {
      restore();
    }
    pinTable("toolCalls", out, EXPECTED_TOOL_CALLS);
  });

  it("function, name, arguments and type of a call", async () => {
    const tables: Record<string, string> = {
      function: `{"id": "c1", "type": "function", "function": $F, "x": 0}`,
      name: `{"id": "c1", "type": "function", "function": {"name": $F, "arguments": "{\\"path\\": \\"a\\"}"}}`,
      arguments: `{"id": "c1", "type": "function", "function": {"name": "write_file", "arguments": $F, "x": 0}}`,
      type: `{"id": "c1", "type": $F, "function": {"name": "f", "arguments": "{}"}}`,
    };
    for (const [field, callTemplate] of Object.entries(tables)) {
      const out: [string, string][] = [];
      const rows = await perForm(
        `[{"role": "user", "content": "q"}, {"role": "assistant", "content": null, "tool_calls": [${callTemplate}]}, ` +
          `{"role": "tool", "tool_call_id": "c1", "content": "done"}]`,
      );
      for (const [label, v] of rows) {
        const h = list(v);
        out.push([label, brief([sanitizeMessageHistory(h).slice(1), marker(h[1], h[2])])]);
      }
      pinTable(`call.${field}`, out, EXPECTED_CALL_MEMBERS[field]);
    }
  });

  it("reasoning_content of an assistant and name of a result", async () => {
    const out: [string, string][] = [];
    const rows = await perForm(
      `[{"role": "user", "content": "q"}, {"role": "assistant", "reasoning_content": $F, "content": null, "tool_calls": [${CALL('"c1"')}]}, ` +
        `{"role": "tool", "name": $F, "tool_call_id": "c1", "content": "r"}]`,
    );
    for (const [label, v] of rows) out.push([label, brief([sanitizeMessageHistory(list(v)).slice(1)])]);
    pinTable("reasoningAndName", out, EXPECTED_REASONING_AND_NAME);
  });
});

describe("content", () => {
  it("content of an assistant whose calls are all dropped, of a result, of a question, of a system message", async () => {
    const out: [string, string][] = [];
    const rows = await perForm(
      `[{"role": "user", "content": "q"}, {"role": "assistant", "content": $F, "tool_calls": [{"id": "c0", "function": {"name": "", "arguments": "{}"}}]}, ` +
        `{"role": "assistant", "content": null, "tool_calls": [${CALL('"c1"')}]}, {"role": "tool", "tool_call_id": "c1", "content": $F}, ` +
        `{"role": "system", "content": $F}]`,
    );
    for (const [label, v] of rows) {
      const [user, dropped, call, result, system] = list(v);
      const resultDict = dict(result);
      const folded = [system, user];
      foldOperationalBlock(folded, "OP");
      out.push([
        label,
        brief([
          sanitizeMessageHistory([user, dropped])[1],
          sanitizeMessageHistory([user, call, result])[2],
          pruneKey(resultDict),
          attempt(() => mergeUserSuffix(resultDict["content"], "S")),
          attempt(() => userSuffixSig(2, resultDict["content"])),
          folded,
        ]),
      ]);
    }
    pinTable("content", out, EXPECTED_CONTENT);
  });

  it("a runtime context already in a system message", async () => {
    installerProfilReseau({ profilReseau: () => ({ id: "lan", mode: "bridge" }) });
    installerMemoireAx({
      detectSitesFromText: () => [],
      detectSessionUrl: async () => null,
      normalizeUrl: (url) => [url, "/"],
      renderSiteContextual: () => "",
    });
    installerPromptsCapacites({
      capabilityWantsRuntimeContext: () => true,
      buildCapabilityBlock: () => null,
    });
    const forms: [string, string][] = [
      ["text with the tag", '"head <runtime_context> tail"'],
      ["text without", '"head"'],
      ["list holding the tag", '["<runtime_context>"]'],
      ["text part with the tag", '[{"type": "text", "text": "<runtime_context>"}]'],
      ...FORMS.filter(([l]) => l !== "absent"),
    ];
    const values = await decoded(forms.map(([, f]) => `{"role": "system", "content": ${f}}`));
    const out: [string, string][] = [];
    for (const [i, [label]] of forms.entries()) {
      const [working] = await assembleOperationalContext([values[i], { role: "user", content: "q" }], {
        allowedToolNames: ["read_file"],
        username: "alice",
      });
      out.push([label, `${show(working).split("<runtime_context>").length - 1} runtime_context`]);
    }
    pinTable("runtimeContext", out, EXPECTED_RUNTIME_CONTEXT);
  });

  it("parts of a question and vision frames", async () => {
    const parts: [string, string][] = [
      ["image_url", '{"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}'],
      ["image", '{"type": "image", "source": {"data": "AAAA"}}'],
      ["text", '{"type": "text", "text": "t"}'],
      ["text without type", '{"text": "t"}'],
      ["text not a string", '{"type": "text", "text": 5}'],
      ["string", '"image_url"'],
      ["null", "null"],
      ["1.0", "1.0"],
    ];
    const out: [string, string][] = [];
    for (const [label, part] of parts) {
      const one = `{"role": "user", "content": [{"type": "text", "text": "q"}, ${part}]}`;
      const h = await decoded(Array.from({ length: 6 }, () => one));
      const pruned = pruneOldVisionFrames(h, 2, 5);
      const folded: unknown[] = [{ role: "system", content: list(dict(h[0])["content"]) }];
      foldOperationalBlock(folded, "OP");
      out.push([
        label,
        brief([
          pruned.map((m, i) => m === h[i]),
          dict(pruned[0])["content"],
          folded,
          userSuffixSig(0, dict(h[0])["content"]),
          mergeUserSuffix(dict(h[0])["content"], "S"),
        ]),
      ]);
    }
    pinTable("parts", out, EXPECTED_PARTS);
  });
});

describe("flags of the harness", () => {
  it("_ephemeral, _task_anchor, _pinned", async () => {
    const restore = surchargerConfig({ PRUNE_PROTECT_TOKENS: 1, PRUNE_MIN_TOKENS: 1 });
    try {
      const out: [string, string][] = [];
      const rows = await perForm(
        `[{"role": "user", "_ephemeral": $F, "content": "x"}, {"role": "user", "content": "a"}, ` +
          `{"role": "user", "_ephemeral": true, "_task_anchor": $F, "content": "b"}, ` +
          `{"role": "assistant", "_pinned": $F, "content": null, "tool_calls": [{"id": "w1", "type": "function", "function": {"name": "write_file", "arguments": "${LONG_ARGS}"}}]}, ` +
          `{"role": "tool", "tool_call_id": "w1", "content": "ok"}, {"role": "user", "content": "q2"}, {"role": "assistant", "content": "a2"}, ` +
          `{"role": "user", "content": "q3"}, {"role": "assistant", "content": "a3"}]`,
      );
      for (const [label, v] of rows) {
        const h = list(v);
        out.push([
          label,
          brief([
            isEphemeral(h[0]),
            taskAnchorIndex(h.slice(1, 3)),
            [...protectedIndices(h.slice(1))].sort((a, b) => a - b),
            (await selectPruneKeys(h.slice(1), { ctxSize: 100_000 })).map(shortKey),
          ]),
        ]);
      }
      pinTable("flags", out, EXPECTED_FLAGS);
    } finally {
      restore();
    }
  });
});

describe("messages of any shape", () => {
  it("non-objects, unknown roles and odd own keys pass through or are dropped as today", async () => {
    const forms: [string, string][] = [
      ...FORMS.filter(([l]) => l !== "absent"),
      ["unknown role", '{"role": "developer", "content": "d"}'],
      ["role not a string", '{"role": 5, "content": "d"}'],
      ["no role", '{"content": "d"}'],
      ["notice", '{"role": "notice", "kind": "compaction"}'],
      [
        "own __proto__ and constructor",
        '{"role": "tool", "__proto__": {"x": 1}, "constructor": "c", "tool_call_id": "c1", "content": "r"}',
      ],
      ["harness key", '{"role": "assistant", "_secret": 1, "content": "u"}'],
    ];
    const values = await decoded(
      forms.map(
        ([, f]) =>
          `[{"role": "user", "content": "q"}, {"role": "assistant", "content": null, "tool_calls": [${CALL('"c1"')}]}, ${f}, ` +
          `{"role": "tool", "tool_call_id": "c1", "content": "r"}]`,
      ),
    );
    const out: [string, string][] = [];
    for (const [i, [label]] of forms.entries()) {
      const h = list(values[i]);
      const marks = applyPruneMarks(h, [pruneKey(dict(h[3])) ?? ""]);
      out.push([
        label,
        brief([
          sanitizeMessageHistory(h).slice(2),
          stripInternalKeys(h)[2],
          ensureUserAnchor(h.slice(2)).length,
          marks.map((m, j) => m === h[j]),
          atomicGroups(h),
        ]),
      ]);
    }
    pinTable("messages", out, EXPECTED_MESSAGES);
  });
});

describe("prune marker of a tool output", () => {
  it("status and facts read from the output", () => {
    const outputs = [
      '{"count": 3}',
      '{"count": 3.0}',
      '{"count": 0.5}',
      '{"count": 1e-05}',
      '{"count": 0.0000001}',
      '{"count": 123456789012345678901234}',
      '{"count": true}',
      '{"count": "3"}',
      '{"count": NaN}',
      '{"count": -0}',
      '{"returncode": 1, "exit_code": 2, "total": 4}',
      '{"matches": [1, 2], "results": []}',
      '{"matches": 7, "files": [1]}',
      '{"error": ""}',
      '{"error": "  "}',
      '{"error": 0}',
      '{"error": []}',
      '{"error": {}}',
      '{"error": {"code": 1}}',
      '{"error": "boom\\nline"}',
      '{"ok": false}',
      '{"ok": true, "error": "ignored"}',
      '{"is_error": true}',
      '{"isError": true}',
      '{"ok": true}\n\n<harness_status>x</harness_status>',
      "Error: boom",
      "traceback (most recent call last)",
      "plain text",
      "[1, 2]",
    ];
    const call = {
      id: "c1",
      function: { name: "grep", arguments: '{"pattern": "x", "path": "src"}' },
    };
    pinTable(
      "facts",
      outputs.map((o) => [o, brief([condensePrunedOutput(o, call)])]),
      EXPECTED_FACTS,
    );
  });
});

describe("numbers given by the callers", () => {
  it("context sizes, limits and counters", async () => {
    const restore = surchargerConfig({ PRUNE_PROTECT_TOKENS: 0, PRUNE_MIN_TOKENS: 0 });
    try {
      const h = await decoded([
        '{"role": "user", "content": "q"}',
        `{"role": "assistant", "content": null, "tool_calls": [${CALL('"c1"')}]}`,
        `{"role": "tool", "tool_call_id": "c1", "content": "${"o".repeat(400)}"}`,
        '{"role": "user", "content": "q2"}',
        '{"role": "assistant", "content": "a2"}',
        '{"role": "user", "content": "q3"}',
        '{"role": "assistant", "content": "a3"}',
      ]);
      const out: [string, string][] = [];
      for (const n of [1000, 1000.7, -5, 0, NaN, Infinity]) {
        const outcomes = [
          attempt(() => emitCapTokens(n)),
          attempt(() => truncateHeadTail("x".repeat(500), n).length),
          await attemptAsync(() => enforceContextBudget(h, 300, { fixedOverheadTokens: n })),
          await attemptAsync(() => enforceContextBudget(h, 300, { dropFloor: n })),
          await attemptAsync(() =>
            fitContext(h, {
              ctxSize: 100_000,
              modelId: null,
              thinkingMode: false,
              toolsFixedTokens: 0,
              realCtxTokens: n,
              realCtxMsgCount: 0,
            }),
          ),
          await attemptAsync(() => selectPruneKeys(h, { ctxSize: n })),
        ];
        out.push([String(n), brief(outcomes.map((o) => (o.length > 40 ? sha(o) : o)))]);
      }
      pinTable("numbers", out, EXPECTED_NUMBERS);
    } finally {
      restore();
    }
  });
});

/** A history in the shapes the writers produce (turn expansion, loop, providers), as stored JSON text. */
const REAL_SHAPES = [
  '{"role": "system", "content": "You are Elpis."}',
  '{"role": "user", "content": "Résume le fichier 日本 😀"}',
  '{"role": "assistant", "content": null, "reasoning_content": "Je lis d\'abord.", "tool_calls": [{"id": "call_a1", "type": "function", "function": {"name": "read_file", "arguments": "{\\"path\\": \\"src/é.py\\", \\"start_line\\": 1.0}"}}]}',
  `{"role": "tool", "tool_call_id": "call_a1", "content": "{\\"ok\\": true, \\"total_lines\\": 120, \\"content\\": \\"${"ligne é 😀\\\\n".repeat(30)}\\"}"}`,
  `{"role": "assistant", "content": "", "_anthropic_thinking": [{"type": "thinking", "thinking": "plan", "signature": "EqQBCkYIBRgCKkA=="}], "tool_calls": [{"id": "toolu_01", "type": "function", "function": {"name": "write_file", "arguments": {"path": "a.txt", "content": "${"é".repeat(2100)}", "10": 1.0, "2": 18446744073709551616}}}, {"id": "toolu_02", "type": "function", "function": {"name": "write_file", "arguments": "${LONG_ARGS}"}}]}`,
  '{"role": "tool", "tool_call_id": "toolu_01", "content": [{"type": "text", "text": "written ✓"}]}',
  '{"role": "tool", "tool_call_id": "toolu_02", "content": "{\\"ok\\": true, \\"diff_stat\\": \\"+1/-0 lines\\"}"}',
  '{"role": "user", "content": [{"type": "text", "text": "Et l\'image ?"}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA", "detail": "low"}}]}',
  '{"role": "assistant", "content": "Voici.", "provider_specific": {"x": 1.0, "n": 12345678901234567890, "e": 1e-07}}',
  '{"role": "tool", "tool_call_id": "orphan", "content": "orphelin"}',
  '{"role": "user", "content": "Suite"}',
];

describe("invariants on the real shapes", () => {
  it("prompt bytes, identity of the messages passed through, prune keys and suffix signatures", async () => {
    const h = await decoded(REAL_SHAPES);
    const before = show(h);
    const keys = h.map((m) => pruneKey(dict(m)));
    const argsKeys = h.flatMap((m) => {
      const calls = dict(m)["tool_calls"];
      return Array.isArray(calls) ? calls.map((c) => argsPruneKey(c)) : [];
    });
    const sanitized = sanitizeMessageHistory(h);
    const marked = applyPruneMarks(h, [keys[3] ?? "", argsKeys[2] ?? ""]);
    const stats: Dict = {};
    const fitted = await fitContext(h, {
      ctxSize: 200_000,
      modelId: null,
      thinkingMode: false,
      toolsFixedTokens: 0,
      pruneKeys: [keys[3] ?? "", argsKeys[2] ?? ""],
      statsOut: stats,
    });
    const extraContents = await decoded([
      '{"result": {"rows": [1.0, 2.5, 18446744073709551616], "nested": [{"type": "tool_result", "content": [{"type": "text", "text": "ü"}]}]}}',
      '[{"type": "text", "text": "q"}, {"type": "tool_result", "tool_use_id": "t1", "content": {"n": 1.0}}]',
      '{"n": NaN}',
    ]);
    pin(
      "realShapes",
      {
        sanitized: collapse(show(sanitized)),
        sanitizedSame: sanitized.map((m) => h.includes(m)),
        marked: collapse(show(marked)),
        markedSame: marked.map((m, i) => m === h[i]),
        fitted: sha(show(fitted)),
        fittedSame: fitted.map((m, i) => m === marked[i] || m === h[i]),
        stats,
        keys: keys.map((k) => (k === null ? null : `${k.slice(0, 70)}…${sha(k)}`)),
        argsKeys: argsKeys.map((k) => (k === null ? null : `${k.slice(0, 40)}…${sha(k)}`)),
        signatures: [...h, ...extraContents.map((c) => ({ content: c }))].map((m, i) =>
          userSuffixSig(i, dict(m)["content"] ?? null),
        ),
        merged: show(mergeUserSuffix(dict(h[7])["content"], "<todo_status>x</todo_status>")),
        unchanged: show(h) === before,
      },
      EXPECTED_REAL_SHAPES,
    );
  });

  it("assembly of the turn keeps the history bytes", async () => {
    installerPromptsCapacites({
      capabilityWantsRuntimeContext: () => false,
      buildCapabilityBlock: () => "CAPS",
    });
    const h = await decoded(REAL_SHAPES);
    const [working, ax] = await assembleOperationalContext(h, {
      allowedToolNames: ["read_file"],
      username: "",
    });
    pin(
      "assembly",
      {
        bytes: sha(show(working)),
        head: show(working[0]).slice(0, 160),
        same: working.map((m) => h.includes(m)),
        ax,
      },
      EXPECTED_ASSEMBLY,
    );
  });
});

/** Seeded generator of a long conversation in the writers' shapes (JSON text). */
function longHistory(seed: number, turns: number): string[] {
  let s = seed >>> 0;
  const rnd = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const words = [
    "fichier",
    "données",
    "résultat",
    "😀",
    "日本",
    "build",
    "test",
    "erreur",
    "ligne",
    "src/app.ts",
  ];
  const text = (n: number): string => Array.from({ length: n }, () => pick(words)).join(" ");
  const esc = (x: string): string => JSON.stringify(x);
  const out = ['{"role": "system", "content": "You are Elpis."}'];
  for (let t = 0; t < turns; t++) {
    out.push(
      rnd() < 0.15
        ? `{"role": "user", "content": [{"type": "text", "text": ${esc(text(12))}}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}]}`
        : `{"role": "user", "content": ${esc(text(10 + Math.floor(rnd() * 40)))}}`,
    );
    const rounds = 1 + Math.floor(rnd() * 3);
    for (let r = 0; r < rounds; r++) {
      const n = 1 + Math.floor(rnd() * 2);
      const calls: string[] = [];
      const results: string[] = [];
      for (let c = 0; c < n; c++) {
        const id = `call_${t}_${r}_${c}`;
        const tool = pick(["read_file", "write_file", "execute_shell", "grep"]);
        const args =
          tool === "write_file"
            ? rnd() < 0.3
              ? `{"path": "f${t}.txt", "content": ${esc(text(400))}, "mode": 1.0}`
              : esc(JSON.stringify({ path: `f${t}.txt`, content: text(rnd() < 0.5 ? 500 : 20) }))
            : esc(JSON.stringify({ path: `src/${t}.ts`, query: text(3) }));
        calls.push(
          `{"id": "${id}", "type": "function", "function": {"name": "${tool}", "arguments": ${args}}}`,
        );
        const body = JSON.stringify({
          ok: rnd() < 0.9,
          total_lines: Math.floor(rnd() * 900),
          content: text(rnd() < 0.3 ? 900 : 60),
        });
        results.push(
          `{"role": "tool", "tool_call_id": "${id}", "content": ${esc(body.replace('"ok"', '"ratio": 1.0, "ok"'))}}`,
        );
      }
      const think = rnd() < 0.3 ? `, "reasoning_content": ${esc(text(30))}` : "";
      out.push(
        `{"role": "assistant", "content": null${think}, "tool_calls": [${calls.join(", ")}]}`,
        ...results,
      );
    }
    out.push(`{"role": "assistant", "content": ${esc(text(30))}}`);
  }
  return out;
}

describe("invariants on a long history", () => {
  it("selection, marks, budget and assembly on 600 messages", async () => {
    const restore = surchargerConfig({ PRUNE_PROTECT_TOKENS: 0, PRUNE_MIN_TOKENS: 0 });
    try {
      installerPromptsCapacites({
        capabilityWantsRuntimeContext: () => false,
        buildCapabilityBlock: () => null,
      });
      const h = await decoded(longHistory(7, 120));
      const before = show(h);
      const keys = await selectPruneKeys(h, { ctxSize: 60_000 });
      const statsFit: Dict = {};
      const fitted = await fitContext(h, {
        ctxSize: 60_000,
        modelId: null,
        thinkingMode: false,
        toolsFixedTokens: 1_000,
        pruneKeys: keys,
        statsOut: statsFit,
      });
      const statsBudget: Dict = {};
      const budget = await enforceContextBudget(h, 30_000, { statsOut: statsBudget, dropFloor: 2 });
      const [working] = await assembleOperationalContext(h, {
        allowedToolNames: ["read_file", "write_file"],
        username: "",
      });
      pin(
        "long",
        {
          messages: h.length,
          keys: [keys.length, keys.filter((k) => k.startsWith("@args|")).length, sha(keys.join("\n"))],
          fitted: [fitted.length, sha(show(fitted)), statsFit],
          budget: [budget.length, sha(show(budget)), statsBudget],
          sanitized: sha(show(sanitizeMessageHistory(h))),
          working: sha(show(working)),
          signatures: sha(h.map((m, i) => userSuffixSig(i, dict(m)["content"])).join(",")),
          unchanged: show(h) === before,
        },
        EXPECTED_LONG,
      );
    } finally {
      restore();
    }
  });
});

// Outcomes of the code under test, written as literals.
const EXPECTED_IDS: Groups = [
  [
    ["absent", "null", '""', "0", "0.0", "false", "[]", "{}"],
    '[{"role":"assistant","content":null,"tool_calls":[{"id":"hist_1_0","type":"function","function":FN}]},{"role":"tool","tool_call_id":"hist_1_0","content":"{\\"ok\\": true}"}] ¦ |12|{"ok": true}|{"ok": true} ¦ null ¦ [[0],[1,2]] ¦ [cleared: tool ok, 12 chars]',
  ],
  [
    ['"c1"'],
    '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"role":"tool","tool_call_id":"c1","content":"{\\"ok\\": true}"}] ¦ c1|12|{"ok": true}|{"ok": true} ¦ @args|c1|2132 ¦ [[0],[1,2]] ¦ [cleared: write_file ok, path=a.txt, 12 chars]',
  ],
  [
    ["1"],
    '[{"role":"assistant","content":null,"tool_calls":[{"id":1,"type":"function","function":FN}]},{"role":"tool","tool_call_id":1,"content":"{\\"ok\\": true}"}] ¦ 1|12|{"ok": true}|{"ok": true} ¦ @args|1|2132 ¦ [[0],[1,2]] ¦ [cleared: write_file ok, path=a.txt, 12 chars]',
  ],
  [
    ["7"],
    '[{"role":"assistant","content":null,"tool_calls":[{"id":7,"type":"function","function":FN}]},{"role":"tool","tool_call_id":7,"content":"{\\"ok\\": true}"}] ¦ 7|12|{"ok": true}|{"ok": true} ¦ @args|7|2132 ¦ [[0],[1,2]] ¦ [cleared: write_file ok, path=a.txt, 12 chars]',
  ],
  [
    ["1.0"],
    '[{"role":"assistant","content":null,"tool_calls":[{"id":1.0,"type":"function","function":FN}]},{"role":"tool","tool_call_id":1.0,"content":"{\\"ok\\": true}"}] ¦ 1.0|12|{"ok": true}|{"ok": true} ¦ @args|1.0|2132 ¦ [[0],[1,2]] ¦ [cleared: write_file ok, path=a.txt, 12 chars]',
  ],
  [
    ["2^64"],
    '[{"role":"assistant","content":null,"tool_calls":[{"id":18446744073709551616,"type":"function","function":FN}]},{"role":"tool","tool_call_id":18446744073709551616,"content":"{\\"ok\\": true}"}] ¦ 18446744073709551616|12|{"ok": true}|{"ok": true} ¦ @args|18446744073709551616|2132 ¦ [[0],[1,2]] ¦ [cleared: write_file ok, path=a.txt, 12 chars]',
  ],
  [
    ["NaN"],
    '<RangeError> ¦ nan|12|{"ok": true}|{"ok": true} ¦ @args|nan|2132 ¦ [[0],[1,2]] ¦ [cleared: write_file ok, path=a.txt, 12 chars]',
  ],
  [
    ["true"],
    '[{"role":"assistant","content":null,"tool_calls":[{"id":true,"type":"function","function":FN}]},{"role":"tool","tool_call_id":true,"content":"{\\"ok\\": true}"}] ¦ True|12|{"ok": true}|{"ok": true} ¦ @args|True|2132 ¦ [[0],[1,2]] ¦ [cleared: write_file ok, path=a.txt, 12 chars]',
  ],
  [
    ['["c1"]'],
    '[{"role":"assistant","content":""}] ¦ [\'c1\']|12|{"ok": true}|{"ok": true} ¦ @args|[\'c1\']|2132 ¦ [[0],[1],[2]] ¦ [cleared: tool ok, 12 chars]',
  ],
  [
    ['{"a": 1}'],
    '[{"role":"assistant","content":""}] ¦ {\'a\': 1}|12|{"ok": true}|{"ok": true} ¦ @args|{\'a\': 1}|2132 ¦ [[0],[1],[2]] ¦ [cleared: tool ok, 12 chars]',
  ],
];

const EXPECTED_RESULT_IDS: Groups = [
  [
    ["absent", "null", '""', "0", "0.0", "false", "[]", "{}"],
    '[{"role":"assistant","content":""}] ¦ [[0],[1,2]] ¦ [cleared: tool ok, 1 chars]',
  ],
  [
    ['"c1"'],
    '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ [[0],[1,2]] ¦ [cleared: write_file ok, path=a.txt, 1 chars]',
  ],
  [
    ["1", "7", "1.0", "2^64", "NaN", "true", '["c1"]', '{"a": 1}'],
    '[{"role":"assistant","content":""}] ¦ [[0],[1],[2]] ¦ [cleared: tool ok, 1 chars]',
  ],
];

const EXPECTED_TOOL_CALLS: Groups = [
  [
    ["absent"],
    '[{"role":"assistant","content":"a1"}] ¦ [[0],[1,2],[3],[4],[5],[6],[7]] ¦ ["c0|4|out0|out0"] ¦ [-1,-1,-1,3,4,5,6,7] ¦ {"drop_floor":1,"over_budget":true,"over_reason":"tail_too_heavy","estimated":92,"budget":50,"ctx_size":200,"dropped":1}',
  ],
  [
    ["null"],
    '[{"role":"assistant","tool_calls":null,"content":"a1"}] ¦ [[0],[1,2],[3],[4],[5],[6],[7]] ¦ ["c0|4|out0|out0"] ¦ [-1,-1,-1,3,4,5,6,7] ¦ {"drop_floor":1,"over_budget":true,"over_reason":"tail_too_heavy","estimated":92,"budget":50,"ctx_size":200,"dropped":1}',
  ],
  [
    ['""'],
    '[{"role":"assistant","tool_calls":"","content":"a1"}] ¦ [[0],[1,2],[3],[4],[5],[6],[7]] ¦ ["c0|4|out0|out0"] ¦ [-1,-1,-1,3,4,5,6,7] ¦ {"drop_floor":1,"over_budget":true,"over_reason":"tail_too_heavy","estimated":92,"budget":50,"ctx_size":200,"dropped":1}',
  ],
  [
    ['"c1"', "1", "7", "1.0", "2^64", "NaN", "true", '["c1"]', '{"a": 1}'],
    '[{"role":"assistant","content":"a1"}] ¦ [[0],[1,2],[3],[4],[5],[6],[7]] ¦ ["c0|4|out0|out0"] ¦ [-1,-1,-1,-1,4,5,6,7] ¦ {"drop_floor":1,"over_budget":true,"over_reason":"tail_too_heavy","estimated":92,"budget":50,"ctx_size":200,"dropped":1}',
  ],
  [
    ["0"],
    '[{"role":"assistant","tool_calls":0,"content":"a1"}] ¦ [[0],[1,2],[3],[4],[5],[6],[7]] ¦ ["c0|4|out0|out0"] ¦ [-1,-1,-1,3,4,5,6,7] ¦ {"drop_floor":1,"over_budget":true,"over_reason":"tail_too_heavy","estimated":92,"budget":50,"ctx_size":200,"dropped":1}',
  ],
  [
    ["0.0"],
    '[{"role":"assistant","tool_calls":0.0,"content":"a1"}] ¦ [[0],[1,2],[3],[4],[5],[6],[7]] ¦ ["c0|4|out0|out0"] ¦ [-1,-1,-1,3,4,5,6,7] ¦ {"drop_floor":1,"over_budget":true,"over_reason":"tail_too_heavy","estimated":92,"budget":50,"ctx_size":200,"dropped":1}',
  ],
  [
    ["false"],
    '[{"role":"assistant","tool_calls":false,"content":"a1"}] ¦ [[0],[1,2],[3],[4],[5],[6],[7]] ¦ ["c0|4|out0|out0"] ¦ [-1,-1,-1,3,4,5,6,7] ¦ {"drop_floor":1,"over_budget":true,"over_reason":"tail_too_heavy","estimated":92,"budget":50,"ctx_size":200,"dropped":1}',
  ],
  [
    ["[]"],
    '[{"role":"assistant","tool_calls":[],"content":"a1"}] ¦ [[0],[1,2],[3],[4],[5],[6],[7]] ¦ ["c0|4|out0|out0"] ¦ [-1,-1,-1,3,4,5,6,7] ¦ {"drop_floor":1,"over_budget":true,"over_reason":"tail_too_heavy","estimated":92,"budget":50,"ctx_size":200,"dropped":1}',
  ],
  [
    ["{}"],
    '[{"role":"assistant","tool_calls":{},"content":"a1"}] ¦ [[0],[1,2],[3],[4],[5],[6],[7]] ¦ ["c0|4|out0|out0"] ¦ [-1,-1,-1,3,4,5,6,7] ¦ {"drop_floor":1,"over_budget":true,"over_reason":"tail_too_heavy","estimated":92,"budget":50,"ctx_size":200,"dropped":1}',
  ],
];

const EXPECTED_REASONING_AND_NAME: Groups = [
  [
    ["absent", "null", '""', "0", "0.0", "false", "[]", "{}"],
    '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"role":"tool","tool_call_id":"c1","content":"r"}]',
  ],
  [
    ['"c1"'],
    '[{"reasoning_content":"c1","role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"name":"c1","role":"tool","tool_call_id":"c1","content":"r"}]',
  ],
  [
    ["1"],
    '[{"reasoning_content":1,"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"name":1,"role":"tool","tool_call_id":"c1","content":"r"}]',
  ],
  [
    ["7"],
    '[{"reasoning_content":7,"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"name":7,"role":"tool","tool_call_id":"c1","content":"r"}]',
  ],
  [
    ["1.0"],
    '[{"reasoning_content":1.0,"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"name":1.0,"role":"tool","tool_call_id":"c1","content":"r"}]',
  ],
  [
    ["2^64"],
    '[{"reasoning_content":18446744073709551616,"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"name":18446744073709551616,"role":"tool","tool_call_id":"c1","content":"r"}]',
  ],
  [["NaN"], "<RangeError>"],
  [
    ["true"],
    '[{"reasoning_content":true,"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"name":true,"role":"tool","tool_call_id":"c1","content":"r"}]',
  ],
  [
    ['["c1"]'],
    '[{"reasoning_content":["c1"],"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"name":["c1"],"role":"tool","tool_call_id":"c1","content":"r"}]',
  ],
  [
    ['{"a": 1}'],
    '[{"reasoning_content":{"a":1},"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":FN}]},{"name":{"a":1},"role":"tool","tool_call_id":"c1","content":"r"}]',
  ],
];

const EXPECTED_CONTENT: Groups = [
  [
    ["absent"],
    '{"role":"assistant","content":""} ¦ {"role":"tool","tool_call_id":"c1","content":null} ¦ null ¦ "S" ¦ throw:TypeError ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["null"],
    '{"role":"assistant","content":""} ¦ {"role":"tool","tool_call_id":"c1","content":null} ¦ null ¦ "S" ¦ "2:2be88ca4242c76e8" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ['""'],
    '{"role":"assistant","content":""} ¦ {"role":"tool","tool_call_id":"c1","content":""} ¦ null ¦ "S" ¦ "2:da39a3ee5e6b4b0d" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ['"c1"'],
    '{"role":"assistant","content":"c1"} ¦ {"role":"tool","tool_call_id":"c1","content":"c1"} ¦ c1|2|c1|c1 ¦ "c1\\n\\nS" ¦ "2:2f22765d04931a07" ¦ [{"role":"system","content":"c1\\n\\n---\\n\\nOP"},USER]',
  ],
  [
    ["0"],
    '{"role":"assistant","content":""} ¦ {"role":"tool","tool_call_id":"c1","content":0} ¦ null ¦ "0\\n\\nS" ¦ "2:b6589fc6ab0dc82c" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["1"],
    '{"role":"assistant","content":1} ¦ {"role":"tool","tool_call_id":"c1","content":1} ¦ null ¦ "1\\n\\nS" ¦ "2:356a192b7913b04c" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["7"],
    '{"role":"assistant","content":7} ¦ {"role":"tool","tool_call_id":"c1","content":7} ¦ null ¦ "7\\n\\nS" ¦ "2:902ba3cda1883801" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["1.0"],
    '{"role":"assistant","content":1.0} ¦ {"role":"tool","tool_call_id":"c1","content":1.0} ¦ null ¦ "1.0\\n\\nS" ¦ "2:e8dc057d3346e56a" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["0.0"],
    '{"role":"assistant","content":""} ¦ {"role":"tool","tool_call_id":"c1","content":0.0} ¦ null ¦ "0.0\\n\\nS" ¦ "2:38f6d7875e3195bd" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["2^64"],
    '{"role":"assistant","content":18446744073709551616} ¦ {"role":"tool","tool_call_id":"c1","content":18446744073709551616} ¦ null ¦ "18446744073709551616\\n\\nS" ¦ "2:08144de84ac9d3f7" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["NaN"],
    '<RangeError> ¦ <RangeError> ¦ null ¦ "nan\\n\\nS" ¦ "2:f7fd9c68f804acda" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["true"],
    '{"role":"assistant","content":true} ¦ {"role":"tool","tool_call_id":"c1","content":true} ¦ null ¦ "True\\n\\nS" ¦ "2:5ffe533b830f08a0" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["false"],
    '{"role":"assistant","content":""} ¦ {"role":"tool","tool_call_id":"c1","content":false} ¦ null ¦ "False\\n\\nS" ¦ "2:7cb6efb98ba5972a" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["[]"],
    '{"role":"assistant","content":""} ¦ {"role":"tool","tool_call_id":"c1","content":[]} ¦ null ¦ [{"type":"text","text":"S"}] ¦ "2:97d170e1550eee4a" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ['["c1"]'],
    '{"role":"assistant","content":["c1"]} ¦ {"role":"tool","tool_call_id":"c1","content":["c1"]} ¦ null ¦ ["c1",{"type":"text","text":"S"}] ¦ "2:db4b33260cfaccc2" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ["{}"],
    '{"role":"assistant","content":""} ¦ {"role":"tool","tool_call_id":"c1","content":{}} ¦ null ¦ "{}\\n\\nS" ¦ "2:bf21a9e8fbc5a384" ¦ [{"role":"system","content":"OP"},USER]',
  ],
  [
    ['{"a": 1}'],
    '{"role":"assistant","content":{"a":1}} ¦ {"role":"tool","tool_call_id":"c1","content":{"a":1}} ¦ null ¦ "{\'a\': 1}\\n\\nS" ¦ "2:e4ad4daad53a2eec" ¦ [{"role":"system","content":"OP"},USER]',
  ],
];

const EXPECTED_RUNTIME_CONTEXT: Groups = [
  [
    [
      "text with the tag",
      "text without",
      "null",
      '""',
      '"c1"',
      "0",
      "1",
      "7",
      "1.0",
      "0.0",
      "2^64",
      "NaN",
      "true",
      "false",
      "[]",
      '["c1"]',
      "{}",
      '{"a": 1}',
    ],
    "1 runtime_context",
  ],
  [["list holding the tag"], "0 runtime_context"],
  [["text part with the tag"], "2 runtime_context"],
];

const EXPECTED_PARTS: Groups = [
  [
    ["image_url"],
    '[false,false,false,false,true,true] ¦ [{"type":"text","text":"q"},{"type":"text","text":"[previous screenshot elided to save context — call desktop_observe to see the current screen]"}] ¦ [{"role":"system","content":"q\\n\\n---\\n\\nOP"}] ¦ 0:c65739c0d5785e43 ¦ [{"type":"text","text":"q"},{"type":"image_url","image_url":{"url":"data:image/png;base64,AAAA"}},{"type":"text","text":"S"}]',
  ],
  [
    ["image"],
    '[true,true,true,true,true,true] ¦ [{"type":"text","text":"q"},{"type":"image","source":{"data":"AAAA"}}] ¦ [{"role":"system","content":"q\\n\\n---\\n\\nOP"}] ¦ 0:94596766fe8e15cf ¦ [{"type":"text","text":"q"},{"type":"image","source":{"data":"AAAA"}},{"type":"text","text":"S"}]',
  ],
  [
    ["text"],
    '[true,true,true,true,true,true] ¦ [{"type":"text","text":"q"},{"type":"text","text":"t"}] ¦ [{"role":"system","content":"q t\\n\\n---\\n\\nOP"}] ¦ 0:a62896c64cabb88c ¦ [{"type":"text","text":"q"},{"type":"text","text":"t"},{"type":"text","text":"S"}]',
  ],
  [
    ["text without type"],
    '[true,true,true,true,true,true] ¦ [{"type":"text","text":"q"},{"text":"t"}] ¦ [{"role":"system","content":"q t\\n\\n---\\n\\nOP"}] ¦ 0:e1c3b65206724246 ¦ [{"type":"text","text":"q"},{"text":"t"},{"type":"text","text":"S"}]',
  ],
  [
    ["text not a string"],
    '[true,true,true,true,true,true] ¦ [{"type":"text","text":"q"},{"type":"text","text":5}] ¦ [{"role":"system","content":"q\\n\\n---\\n\\nOP"}] ¦ 0:0ca947105212e366 ¦ [{"type":"text","text":"q"},{"type":"text","text":5},{"type":"text","text":"S"}]',
  ],
  [
    ["string"],
    '[true,true,true,true,true,true] ¦ [{"type":"text","text":"q"},"image_url"] ¦ [{"role":"system","content":"q\\n\\n---\\n\\nOP"}] ¦ 0:fc8639e58c842894 ¦ [{"type":"text","text":"q"},"image_url",{"type":"text","text":"S"}]',
  ],
  [
    ["null"],
    '[true,true,true,true,true,true] ¦ [{"type":"text","text":"q"},null] ¦ [{"role":"system","content":"q\\n\\n---\\n\\nOP"}] ¦ 0:e4dbeb88723d301a ¦ [{"type":"text","text":"q"},null,{"type":"text","text":"S"}]',
  ],
  [
    ["1.0"],
    '[true,true,true,true,true,true] ¦ [{"type":"text","text":"q"},1.0] ¦ [{"role":"system","content":"q\\n\\n---\\n\\nOP"}] ¦ 0:09c624bb904a311d ¦ [{"type":"text","text":"q"},1.0,{"type":"text","text":"S"}]',
  ],
];

const EXPECTED_FLAGS: Groups = [
  [
    ["absent", "null", '""', "0", "0.0", "false", "[]", "{}"],
    'false ¦ 0 ¦ [6] ¦ ["w1|2|ok","@args|w1|2132"]',
  ],
  [['"c1"', "1", "7", "1.0", "2^64", "NaN", "true", '["c1"]', '{"a": 1}'], 'true ¦ 1 ¦ [2,6] ¦ ["w1|2|ok"]'],
];

const EXPECTED_MESSAGES: Groups = [
  [
    ["null"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ null ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ['""'],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦  ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ['"c1"'],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ c1 ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["0"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ 0 ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["1"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ 1 ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["7"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ 7 ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["1.0"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ 1.0 ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["0.0"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ 0.0 ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["2^64"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ 18446744073709551616 ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["NaN"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ <RangeError> ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["true"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ true ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["false"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ false ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["[]"],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ [] ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ['["c1"]'],
    '[{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ ["c1"] ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3]]',
  ],
  [
    ["{}"],
    '[{},{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ {} ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3],[2]]',
  ],
  [
    ['{"a": 1}'],
    '[{"a":1},{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ {"a":1} ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3],[2]]',
  ],
  [
    ["unknown role"],
    '[{"role":"developer","content":"d"},{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ {"role":"developer","content":"d"} ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3],[2]]',
  ],
  [
    ["role not a string"],
    '[{"role":5,"content":"d"},{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ {"role":5,"content":"d"} ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3],[2]]',
  ],
  [
    ["no role"],
    '[{"content":"d"},{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ {"content":"d"} ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3],[2]]',
  ],
  [
    ["notice"],
    '[{"role":"notice","kind":"compaction"},{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ {"role":"notice","kind":"compaction"} ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3],[2]]',
  ],
  [
    ["own __proto__ and constructor"],
    '[{"__proto__":{"x":1},"role":"tool","tool_call_id":"c1","content":"r"}] ¦ {"role":"tool","constructor":"c","tool_call_id":"c1","content":"r"} ¦ 3 ¦ [true,true,false,false] ¦ [[0],[1,2,3]]',
  ],
  [
    ["harness key"],
    '[{"role":"assistant","_secret":1,"content":"u"},{"role":"tool","tool_call_id":"c1","content":"r"}] ¦ {"role":"assistant","content":"u"} ¦ 3 ¦ [true,true,true,false] ¦ [[0],[1,3],[2]]',
  ],
];

const EXPECTED_FACTS: Groups = [
  [['{"count": 3}'], "[cleared: grep ok, path=src, 12 chars, count=3]"],
  [['{"count": 3.0}', '{"count": "3"}', '{"count": NaN}'], "[cleared: grep ok, path=src, 14 chars]"],
  [['{"count": 0.5}'], "[cleared: grep ok, path=src, 14 chars, count=0.5]"],
  [['{"count": 1e-05}'], "[cleared: grep ok, path=src, 16 chars, count=1e-05]"],
  [['{"count": 0.0000001}'], "[cleared: grep ok, path=src, 20 chars, count=1e-07]"],
  [
    ['{"count": 123456789012345678901234}'],
    "[cleared: grep ok, path=src, 35 chars, count=123456789012345678901234]",
  ],
  [['{"count": true}'], "[cleared: grep ok, path=src, 15 chars]"],
  [['{"count": -0}'], "[cleared: grep ok, path=src, 13 chars, count=0]"],
  [
    ['{"returncode": 1, "exit_code": 2, "total": 4}'],
    "[cleared: grep ok, path=src, 45 chars, exit=1, total=4]",
  ],
  [['{"matches": [1, 2], "results": []}'], "[cleared: grep ok, path=src, 34 chars, 2 matches, 0 results]"],
  [['{"matches": 7, "files": [1]}'], "[cleared: grep ok, path=src, 28 chars, 7 matches, 1 files]"],
  [['{"error": ""}', '{"error": []}', '{"error": {}}'], "[cleared: grep ok, path=src, 13 chars]"],
  [['{"error": "  "}'], "[cleared: grep error, path=src, 15 chars]"],
  [['{"error": 0}'], "[cleared: grep ok, path=src, 12 chars]"],
  [['{"error": {"code": 1}}'], "[cleared: grep error, path=src, 22 chars]"],
  [['{"error": "boom\\nline"}'], "[cleared: grep error, path=src, 23 chars, error=boom line]"],
  [['{"ok": false}'], "[cleared: grep error, path=src, 13 chars]"],
  [['{"ok": true, "error": "ignored"}'], "[cleared: grep ok, path=src, 32 chars]"],
  [['{"is_error": true}'], "[cleared: grep error, path=src, 18 chars]"],
  [['{"isError": true}'], "[cleared: grep error, path=src, 17 chars]"],
  [['{"ok": true}\n\n<harness_status>x</harness_status>'], "[cleared: grep ok, path=src, 48 chars]"],
  [["Error: boom"], "[cleared: grep error, path=src, 11 chars]"],
  [["traceback (most recent call last)"], "[cleared: grep error, path=src, 33 chars]"],
  [["plain text"], "[cleared: grep ok, path=src, 10 chars]"],
  [["[1, 2]"], "[cleared: grep ok, path=src, 6 chars]"],
];

const EXPECTED_NUMBERS: Groups = [
  [
    ["1000", "1000.7"],
    "2400 ¦ 836 ¦ 12b596708df0bc19 ¦ 3b5af1977b4261c5 ¦ 12b596708df0bc19 ¦ 4b931186e41d1824",
  ],
  [["-5", "0"], "2400 ¦ 51 ¦ 3b5af1977b4261c5 ¦ 3b5af1977b4261c5 ¦ 12b596708df0bc19 ¦ []"],
  [["NaN"], "2400 ¦ throw:ValueError ¦ 3b5af1977b4261c5 ¦ 3b5af1977b4261c5 ¦ 12b596708df0bc19 ¦ []"],
  [
    ["Infinity"],
    "throw:OverflowError ¦ throw:OverflowError ¦ throw:OverflowError ¦ throw:OverflowError ¦ throw:OverflowError ¦ throw:OverflowError",
  ],
];

const EXPECTED_CALL_MEMBERS: Record<string, Groups> = {
  function: [
    [
      [
        "absent",
        "null",
        '""',
        '"c1"',
        "0",
        "1",
        "7",
        "1.0",
        "0.0",
        "2^64",
        "NaN",
        "true",
        "false",
        "[]",
        '["c1"]',
        "{}",
        '{"a": 1}',
      ],
      '[{"role":"assistant","content":""}] ¦ [cleared: tool ok, 4 chars]',
    ],
  ],
  name: [
    [
      ["absent", "null", '""', "0", "0.0", "false", "[]", "{}"],
      '[{"role":"assistant","content":""}] ¦ [cleared: tool ok, path=a, 4 chars]',
    ],
    [
      ['"c1"'],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"c1","arguments":"{\\"path\\": \\"a\\"}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: c1 ok, path=a, 4 chars]',
    ],
    [
      ["1"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":1,"arguments":"{\\"path\\": \\"a\\"}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: tool ok, path=a, 4 chars]',
    ],
    [
      ["7"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":7,"arguments":"{\\"path\\": \\"a\\"}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: tool ok, path=a, 4 chars]',
    ],
    [
      ["1.0"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":1.0,"arguments":"{\\"path\\": \\"a\\"}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: tool ok, path=a, 4 chars]',
    ],
    [
      ["2^64"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":18446744073709551616,"arguments":"{\\"path\\": \\"a\\"}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: tool ok, path=a, 4 chars]',
    ],
    [["NaN"], "<RangeError> ¦ [cleared: tool ok, path=a, 4 chars]"],
    [
      ["true"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":true,"arguments":"{\\"path\\": \\"a\\"}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: tool ok, path=a, 4 chars]',
    ],
    [
      ['["c1"]'],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":["c1"],"arguments":"{\\"path\\": \\"a\\"}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: tool ok, path=a, 4 chars]',
    ],
    [
      ['{"a": 1}'],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":{"a":1},"arguments":"{\\"path\\": \\"a\\"}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: tool ok, path=a, 4 chars]',
    ],
  ],
  arguments: [
    [
      [
        "absent",
        "null",
        '""',
        '"c1"',
        "0",
        "1",
        "7",
        "1.0",
        "0.0",
        "2^64",
        "NaN",
        "true",
        "false",
        "[]",
        '["c1"]',
        "{}",
      ],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"write_file","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: write_file ok, 4 chars]',
    ],
    [
      ['{"a": 1}'],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"write_file","arguments":"{\\"a\\": 1}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: write_file ok, 4 chars]',
    ],
  ],
  type: [
    [
      ["absent", "null", '""', "0", "0.0", "false", "[]", "{}"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"f","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: f ok, 4 chars]',
    ],
    [
      ['"c1"'],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"c1","function":{"name":"f","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: f ok, 4 chars]',
    ],
    [
      ["1"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":1,"function":{"name":"f","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: f ok, 4 chars]',
    ],
    [
      ["7"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":7,"function":{"name":"f","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: f ok, 4 chars]',
    ],
    [
      ["1.0"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":1.0,"function":{"name":"f","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: f ok, 4 chars]',
    ],
    [
      ["2^64"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":18446744073709551616,"function":{"name":"f","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: f ok, 4 chars]',
    ],
    [["NaN"], "<RangeError> ¦ [cleared: f ok, 4 chars]"],
    [
      ["true"],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":true,"function":{"name":"f","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: f ok, 4 chars]',
    ],
    [
      ['["c1"]'],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":["c1"],"function":{"name":"f","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: f ok, 4 chars]',
    ],
    [
      ['{"a": 1}'],
      '[{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":{"a":1},"function":{"name":"f","arguments":"{}"}}]},{"role":"tool","tool_call_id":"c1","content":"done"}] ¦ [cleared: f ok, 4 chars]',
    ],
  ],
};

const EXPECTED_REAL_SHAPES = {
  sanitized:
    '[{"role":"system","content":"You are Elpis."},{"role":"user","content":"Résume le fichier 日本 😀"},{"reasoning_content":"Je lis d\'abord.","role":"assistant","content":null,"tool_calls":[{"id":"call_a1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"src/é.py\\", \\"start_line\\": 1.0}"}}]},{"role":"tool","tool_call_id":"call_a1","content":"{\\"ok\\": true, \\"total_lines\\": 120, \\"content\\": \\"ligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\nligne é 😀\\\\n\\"}"},{"_anthropic_thinking":[{"type":"thinking","thinking":"plan","signature":"EqQBCkYIBRgCKkA=="}],"role":"assistant","content":"","tool_calls":[{"id":"toolu_01","type":"function","function":{"name":"write_file","arguments":"{\\"path\\": \\"a.txt\\", \\"content\\": \\"é×2100\\", \\"10\\": 1.0, \\"2\\": 18446744073709551616}"}},{"id":"toolu_02","type":"function","function":{"name":"write_file","arguments":"{\\"path\\": \\"a.txt\\", \\"content\\": \\"x×2100\\"}"}}]},{"role":"tool","tool_call_id":"toolu_01","content":[{"type":"text","text":"written ✓"}]},{"role":"tool","tool_call_id":"toolu_02","content":"{\\"ok\\": true, \\"diff_stat\\": \\"+1/-0 lines\\"}"},{"role":"user","content":[{"type":"text","text":"Et l\'image ?"},{"type":"image_url","image_url":{"url":"data:image/png;base64,AAAA","detail":"low"}}]},{"role":"assistant","content":"Voici.","provider_specific":{"x":1.0,"n":12345678901234567890,"e":1e-07}},{"role":"user","content":"Suite"}]',
  sanitizedSame: [true, true, false, false, false, false, false, true, true, true],
  marked:
    '[{"role":"system","content":"You are Elpis."},{"role":"user","content":"Résume le fichier 日本 😀"},{"role":"assistant","content":null,"reasoning_content":"Je lis d\'abord.","tool_calls":[{"id":"call_a1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"src/é.py\\", \\"start_line\\": 1.0}"}}]},{"role":"tool","tool_call_id":"call_a1","content":"[Old tool output cleared: read_file ok, path=src/é.py, 407 chars, lines=120 — use session_search to retrieve it]"},{"role":"assistant","content":"","_anthropic_thinking":[{"type":"thinking","thinking":"plan","signature":"EqQBCkYIBRgCKkA=="}],"tool_calls":[{"id":"toolu_01","type":"function","function":{"name":"write_file","arguments":{"path":"a.txt","content":"é×2100","10":1.0,"2":18446744073709551616}}},{"id":"toolu_02","type":"function","function":{"name":"write_file","arguments":"{\\"path\\": \\"a.txt\\", \\"content\\": \\"[content elided: 2100 chars, sha256 bc7b5d333dd6 — re-read the file if needed]\\"}"}}]},{"role":"tool","tool_call_id":"toolu_01","content":[{"type":"text","text":"written ✓"}]},{"role":"tool","tool_call_id":"toolu_02","content":"{\\"ok\\": true, \\"diff_stat\\": \\"+1/-0 lines\\"}"},{"role":"user","content":[{"type":"text","text":"Et l\'image ?"},{"type":"image_url","image_url":{"url":"data:image/png;base64,AAAA","detail":"low"}}]},{"role":"assistant","content":"Voici.","provider_specific":{"x":1.0,"n":12345678901234567890,"e":1e-07}},{"role":"tool","tool_call_id":"orphan","content":"orphelin"},{"role":"user","content":"Suite"}]',
  markedSame: [true, true, true, false, false, true, true, true, true, true, true],
  fitted: "4486ac431e916302",
  fittedSame: [true, true, true, false, false, true, true, true, true, true, true],
  stats: {
    fastpath: false,
    dropped: 0,
    drop_floor: 0,
  },
  keys: [
    "|14|You are Elpis.|You are Elpis.…33be51517526698d",
    "|22|Résume le fichier 日本 😀|Résume le fichier 日本 😀…0758b5db6eaba927",
    null,
    'call_a1|377|{"ok": true, "total_lines": 120, "content": "lig|\\nligne é…571deef85a00cf48',
    null,
    null,
    'toolu_02|40|{"ok": true, "diff_stat": "+1/-0 lines"}|{"ok": true, "dif…1e04d2a468a8d55a',
    null,
    "|6|Voici.|Voici.…ff8a67b155e8fc7d",
    "orphan|8|orphelin|orphelin…4c7c37a560348893",
    "|5|Suite|Suite…c88ad6117ec109db",
  ],
  argsKeys: [null, null, '@args|toolu_02|2132|{"path": "a.txt", "c…b9a8e3f5157b63db'],
  signatures: [
    "0:43df2efb490df566",
    "1:978679a864e79dde",
    "2:2be88ca4242c76e8",
    "3:4a8cb117d552f03e",
    "4:da39a3ee5e6b4b0d",
    "5:1ee9d15f594dce05",
    "6:bb2bf062b26bd86c",
    "7:dd28170009bd5ae6",
    "8:040b3ebdf6dd608e",
    "9:5d6671692ea1edff",
    "10:6463c49f51ec289a",
    "11:6ae6f9e4c640a632",
    "12:9e4a27c435d4f1b8",
    "13:577e255e1068ef97",
  ],
  merged:
    '[{"type":"text","text":"Et l\'image ?"},{"type":"image_url","image_url":{"url":"data:image/png;base64,AAAA","detail":"low"}},{"type":"text","text":"<todo_status>x</todo_status>"}]',
  unchanged: true,
};

const EXPECTED_ASSEMBLY = {
  bytes: "9e999a7d8d463f85",
  head: '{"role":"system","content":"You are Elpis.\\n\\n---\\n\\n# Active tools (this session)\\n\\nThe tools callable this session are EXACTLY the ones below — a tool absent',
  same: [false, true, false, false, false, false, false, true, true, true],
  ax: "",
};

const EXPECTED_LONG = {
  messages: 833,
  keys: [361, 22, "d01f35960bd96a07"],
  fitted: [
    132,
    "30fa4ab14d5329e6",
    {
      fastpath: false,
      dropped: 701,
      drop_floor: 403,
    },
  ],
  budget: [
    31,
    "49d3f3f9c608ecfc",
    {
      drop_floor: 460,
      dropped: 802,
    },
  ],
  sanitized: "4df7d0ded002c285",
  working: "f1af2d5953693a12",
  signatures: "4ad05593cb8d72f6",
  unchanged: true,
};
