// SPDX-License-Identifier: MIT
/** apps/core/test/context/compression-characterization.test.ts — how the compression reads a history, its stored state and the summariser's reply: serialised text, turn split, anchor, state, outcome per form. */
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";

import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { getChat } from "../../src/chat/stockage";
import { serializeForCompression, extractArtifactLedger } from "../../src/context/compression/serialiseur";
import {
  closeEndpointClient,
  maybeCompressConversation,
  pinTaskAnchor,
  splitByTurnIndex,
} from "../../src/context/compresseur";
import type { LlamaChatFn } from "../../src/context/compresseur";
import {
  applyPersistedState,
  countTurns,
  dropLeadingTurns,
  extractCompressionState,
  leadingTurnGroups,
  stripSummaryMessages,
} from "../../src/context/etat-compression";
import { installerPortCompresseur } from "../../src/context/ports";
import { corpsJsonSortant } from "../../src/llm/client-http";

const count = (messages: readonly unknown[]): number[] =>
  messages.map((m) => {
    const c = estDict(m) ? m["content"] : undefined;
    return 4 + (typeof c === "string" ? Array.from(c).length : 50);
  });

vi.mock("../../src/context/tokens", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  countTokensForMessages: async (messages: readonly unknown[]) => count(messages).reduce((a, b) => a + b, 0),
  countMessagesTokensPerMsg: async (messages: readonly unknown[]) => count(messages),
}));
vi.mock("../../src/llm/modeles", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getModelContextSize: async () => 8192,
}));
vi.mock("@elpis/config", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  reloadCompressionConfigFromDisk: () => false,
}));

let db: BaseDeTest;
let chatNo = 0;
let server: Server;
let endpoint = "";
let reply = "{}";

beforeAll(async () => {
  db = ouvrirBaseDeTest("sqlite");
  await initialiserBase(db.base);
  await db.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('u', 's', 'h', 0)",
  );
  server = createServer((req, res) => {
    req.on("data", () => undefined);
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(reply) });
      res.end(reply);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const address = server.address();
  endpoint = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/v1/chat/completions`;
  installerPortCompresseur({
    userIdParNom: async () => null,
    sessionIndexMessages: async (rows) => rows.length,
    recordTurnUsage: (usage) => {
      usages.push(show(usage));
    },
  });
});
afterAll(async () => {
  installerPortCompresseur(null);
  await closeEndpointClient();
  await new Promise<void>((ok) => server.close(() => ok()));
  await db.fermer();
});

const usages: string[] = [];

/** Each JSON text decoded by the stored-chat reader (`getChat`). */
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
    const v = fn();
    return typeof v === "string" ? v : show(v);
  } catch (e) {
    return `throw:${e instanceof Error ? e.name : "?"}`;
  }
}

const sha = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 16);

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

function list(v: unknown): Dict[] {
  if (!Array.isArray(v) || !v.every(estDict)) throw new Error("not a list of objects");
  return v;
}

const FORMS: readonly [string, string][] = [
  ["absent", ""],
  ["null", "null"],
  ['""', '""'],
  ['"c1"', '"c1"'],
  ["0", "0"],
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

function withForm(template: string, form: string): string {
  if (form !== "") return template.replaceAll("$F", form);
  return template
    .replace(/"[^"]*": \$F, /g, "")
    .replace(/, "[^"]*": \$F/g, "")
    .replaceAll("$F, ", "")
    .replace(/"[^"]*": \$F/g, "");
}

async function perForm(template: string): Promise<[string, Dict[]][]> {
  const values = await decoded(FORMS.map(([, f]) => withForm(template, f)));
  return FORMS.map(([label], i) => [label, list(values[i])]);
}

const USER = '{"role": "user", "content": "q"}';
const ser = (h: readonly Dict[]): string => serializeForCompression(h);
const ledger = (h: readonly unknown[]): string => show(extractArtifactLedger(h));

describe("serialised text and ledger", () => {
  const tables: Record<string, string> = {
    toolCalls: `[${USER}, {"role": "assistant", "tool_calls": $F, "content": "a"}, {"role": "tool", "tool_call_id": "c1", "content": "r"}]`,
    ids: `[${USER}, {"role": "assistant", "content": null, "tool_calls": [{"id": $F, "type": "function", "function": {"name": "read_file", "arguments": "{\\"path\\": \\"a\\"}"}}, {"id": $F, "type": "function", "function": {"name": "write_file", "arguments": "{\\"path\\": \\"b\\"}"}}]}, {"role": "tool", "tool_call_id": $F, "content": "{\\"ok\\": true}"}]`,
    name: `[${USER}, {"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": $F, "arguments": "{\\"path\\": \\"a\\"}"}}]}, {"role": "tool", "tool_call_id": "c1", "content": "r"}]`,
    function: `[${USER}, {"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": $F}]}, {"role": "tool", "tool_call_id": "c1", "content": "r"}]`,
    arguments: `[${USER}, {"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read_file", "arguments": $F}}, {"id": "c2", "type": "function", "function": {"name": "write_file", "arguments": $F}}]}]`,
    path: `[${USER}, {"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "write_file", "arguments": {"path": $F, "paths": $F, "name": $F, "repo": $F}}}]}]`,
    pathList: `[${USER}, {"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "write_file", "arguments": {"paths": [$F, "b"]}}}]}]`,
    toolName: `[${USER}, {"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read_file", "arguments": "{}"}}]}, {"role": "tool", "name": $F, "tool_call_id": "c1", "content": "r"}]`,
    content: `[{"role": "user", "content": $F}, {"role": "assistant", "content": $F}, {"role": "tool", "tool_call_id": "c1", "content": $F}, {"role": "system", "content": $F}]`,
    role: `[{"role": $F, "content": "x"}, ${USER}]`,
    afterResult: `[${USER}, {"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read_file", "arguments": "{}"}}]}, {"role": "tool", "tool_call_id": "c1", "content": "r"}, {"role": "assistant", "content": "a", "tool_calls": $F}, {"role": "user", "content": "q2"}]`,
  };
  for (const [name, template] of Object.entries(tables)) {
    it(name, async () => {
      const rows: [string, string][] = [];
      for (const [label, h] of await perForm(template)) {
        const turns = [countTurns(h), leadingTurnGroups(h).length, dropLeadingTurns(h, 1).length];
        rows.push([label, [attempt(() => ser(h)), attempt(() => ledger(h)), show(turns)].join(" ¦ ")]);
      }
      pin(`ser.${name}`, grouped(rows), EXPECTED[`ser.${name}`]);
    });
  }

  it("an integer call id and its digits as the result id", async () => {
    const h = list(
      await decoded([
        USER,
        '{"role": "assistant", "content": null, "tool_calls": [{"id": 7, "type": "function", "function": {"name": "write_file", "arguments": "{\\"path\\": \\"b\\"}"}}]}',
        '{"role": "tool", "tool_call_id": "7", "content": "{\\"ok\\": true}"}',
      ]),
    );
    pin("mixedIds", [ser(h), ledger(h)], EXPECTED["mixedIds"]);
  });

  it("the turn split and the list without summary hold the original messages", async () => {
    const h = list(
      await decoded([
        '{"role": "system", "content": "S"}',
        `{"role": "system", "content": "${CARRIER}"}`,
        USER,
        '{"role": "assistant", "content": "a"}',
        '{"role": "user", "content": "q2"}',
        '{"role": "assistant", "content": "a2"}',
      ]),
    );
    const [system, compressible, , recent] = splitByTurnIndex(h, 1, 0);
    expect(system[0]).toBe(h[0]);
    expect(compressible[0]).toBe(h[2]);
    expect(recent.at(-1)).toBe(h[5]);
    const stripped = stripSummaryMessages(h);
    expect(stripped.length).toBe(5);
    expect(stripped[1]).toBe(h[2]);
  });

  it("an entry that is not an object", async () => {
    const values = await decoded(
      FORMS.map(([, f]) => withForm(`[${USER}, $F, {"role": "assistant", "content": "a"}]`, f)),
    );
    const rows: [string, string][] = FORMS.map(([label], i) => {
      const h = values[i];
      if (!Array.isArray(h)) throw new Error("not a list");
      const turns = [countTurns(h), leadingTurnGroups(h).length, dropLeadingTurns(h, 1).length];
      return [label, [attempt(() => ledger(h)), show(turns)].join(" ¦ ")];
    });
    pin("entry", grouped(rows), EXPECTED["entry"]);
  });

  it("turn split and anchor pin", async () => {
    const rows: [string, string][] = [];
    for (const [label, h] of await perForm(
      `[{"role": "user", "content": $F}, {"role": "assistant", "content": "a1", "tool_calls": $F}, {"role": "tool", "tool_call_id": "c1", "content": "r"}, {"role": "assistant", "content": "a2"}, {"role": "user", "content": "q2"}, {"role": "assistant", "content": "a3"}]`,
    )) {
      const split = splitByTurnIndex(h, 1, 1).map((zone) => zone.length);
      rows.push([label, [show(split), show(pinTaskAnchor(h.slice(3), h.slice(0, 3)))].join(" ¦ ")]);
    }
    pin("split", grouped(rows), EXPECTED["split"]);
  });
});

const META = "[COMPRESSION_META v=1 round=2 covered_turns=5]";
const CARRIER = "[COMPRESSED_SUMMARY_V1]\\nsummary text\\n[/COMPRESSED_SUMMARY_V1]\\n\\nnote";
const LEDGER = "[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]";

describe("stored compression state", () => {
  it("the carrier message as the store holds it", async () => {
    const forms: [string, string][] = [
      ["meta", `"${META}\\n${CARRIER}\\n\\n${LEDGER}"`],
      ["no meta", `"${CARRIER}"`],
      ["non-ASCII digits", `"[COMPRESSION_META v=1 round=\u0663 covered_turns=\u0664]\\n${CARRIER}"`],
      ["huge digits", `"[COMPRESSION_META v=1 round=${"9".repeat(400)} covered_turns=1]\\n${CARRIER}"`],
      ["round 0", `"[COMPRESSION_META v=1 round=0 covered_turns=0]\\n${CARRIER}"`],
      ["no end marker", `"${META}\\n[COMPRESSED_SUMMARY_V1]\\nsummary"`],
      ["parts", `[{"type": "text", "text": "${META}\\n${CARRIER}"}]`],
      ...FORMS.filter(([l]) => l !== "absent" && l !== '"c1"'),
    ];
    const values = await decoded(forms.map(([, f]) => `[{"role": "system", "content": ${f}}]`));
    const rows: [string, string][] = forms.map(([label], i) => [
      label,
      attempt(() => extractCompressionState(list(values[i]))),
    ]);
    pin("state.read", grouped(rows), EXPECTED["state.read"]);
  });

  it("the state applied to the next turn", async () => {
    const rows: [string, string][] = [];
    for (const key of ["summary_xml", "round", "covered_turns", "ledger_block"]) {
      const base = { summary_xml: '"summary"', round: "2", covered_turns: "1", ledger_block: `"${LEDGER}"` };
      const values = await decoded(
        FORMS.map(([, f]) => {
          const state = Object.entries({ ...base, [key]: f })
            .filter(([, v]) => v !== "")
            .map(([k, v]) => `"${k}": ${v}`)
            .join(", ");
          return `{${state}}`;
        }),
      );
      const h = list(
        await decoded([
          '{"role": "system", "content": "S"}',
          USER,
          '{"role": "assistant", "content": "a"}',
          '{"role": "user", "content": "q2"}',
          '{"role": "assistant", "content": "a2"}',
        ]),
      );
      const restore = surchargerConfig({ COMPRESSION_KEEP_RECENT: 1, COMPRESSION_KEEP_BRIDGE: 0 });
      try {
        FORMS.forEach(([label], i) => {
          const state = values[i];
          rows.push([
            `${key}=${label}`,
            attempt(() => (estDict(state) ? applyPersistedState(h, state) : "not a state")),
          ]);
        });
      } finally {
        restore();
      }
    }
    pin("state.apply", grouped(rows), EXPECTED["state.apply"]);
  });
});

const LONG = '"{\\"ok\\": true, \\"content\\": \\"' + "x".repeat(400) + '\\"}"';
const HISTORY = [
  '{"role": "system", "content": "S"}',
  '{"role": "user", "content": [{"type": "text", "text": "look é"}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}, {"type": "image", "source": {"data": "BBBB"}}]}',
  '{"role": "assistant", "content": null, "tool_calls": [{"id": "call_0", "type": "function", "function": {"name": "read_file", "arguments": {"path": "a.txt", "n": 1.0}}}, {"id": "call_1", "type": "function", "function": {"name": "write_file", "arguments": {"path": "b.txt", "content": "x"}}}, {"id": "call_2", "type": "function", "function": {"name": "", "arguments": "{}"}}]}',
  '{"role": "tool", "tool_call_id": "call_0", "content": "r0"}',
  '{"role": "tool", "tool_call_id": "call_1", "content": "{\\"ok\\": true}"}',
  '{"role": "tool", "tool_call_id": "call_2", "content": "unknown tool"}',
  '{"role": "assistant", "content": "seen"}',
  ...Array.from({ length: 6 }, (_v, i) => [
    `{"role": "user", "content": "question ${i} é"}`,
    `{"role": "assistant", "content": null, "tool_calls": [{"id": ${i + 1}, "type": "function", "function": {"name": "write_file", "arguments": "{\\"path\\": \\"f${i}.txt\\", \\"content\\": \\"data\\"}"}}]}`,
    `{"role": "tool", "tool_call_id": ${i + 1}, "content": ${LONG}}`,
    `{"role": "assistant", "content": "done ${i}"}`,
  ]).flat(),
];
const SUMMARY = "## Context\nThe user asked six questions; files f0 to f5 were written.\n## Next\nNothing.";

async function compressWith(prevState: Dict | null, manual = true): Promise<string> {
  const h = list(await decoded(HISTORY));
  const prompts: string[] = [];
  const llama: LlamaChatFn = async (messages) => {
    prompts.push(show(messages));
    return [SUMMARY, { model: "m" }];
  };
  const events: string[] = [];
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
  const restore = surchargerConfig({
    COMPRESSION_KEEP_RECENT: 2,
    COMPRESSION_KEEP_BRIDGE: 1,
    COMPRESSION_MAX_PER_CHAT: 3,
  });
  try {
    const [out, stats] = await maybeCompressConversation(h, {
      llamaChatFn: llama,
      onEvent: (ev) => {
        events.push(show(ev));
      },
      manual,
      prevState,
      ctxSizeTokens: 8192,
    });
    return [sha(prompts.join("\n")), sha(show(out)), show(stats), sha(events.join("\n"))].join(" ¦ ");
  } finally {
    restore();
    clock.mockRestore();
  }
}

describe("compression of a history in the writers' shapes", () => {
  it("numeric engine ids, write calls and their results", async () => {
    const h = list(await decoded(HISTORY));
    pin(
      "writer",
      { serialised: sha(ser(h)), ledger: ledger(h), result: await compressWith(null) },
      EXPECTED["writer"],
    );
  });

  it("the previous state given by the caller", async () => {
    const rows: [string, string][] = [];
    for (const key of ["round", "applied_drop_turns", "covered_turns"]) {
      const states = await decoded(
        FORMS.map(([, f]) =>
          f === "" ? '{"applied_drop": true}' : `{"applied_drop": true, "${key}": ${f}, "covered_turns": 2}`,
        ),
      );
      for (const [i, [label]] of FORMS.entries()) {
        const state = states[i];
        rows.push([`${key}=${label}`, estDict(state) ? (await compressWith(state)).split(" ¦ ")[2]! : "-"]);
      }
    }
    pin("prevState", grouped(rows), EXPECTED["prevState"]);
  });
});

describe("the summariser's reply", () => {
  it("choices, message, content and usage of the endpoint's answer", async () => {
    const forms: [string, string][] = [
      [
        "normal",
        `{"choices": [{"message": {"content": "${SUMMARY.replaceAll("\n", "\\n")}"}}], "usage": {"prompt_tokens": 9}}`,
      ],
      ["no usage", `{"choices": [{"message": {"content": "${SUMMARY.replaceAll("\n", "\\n")}"}}]}`],
      [
        "usage null",
        `{"choices": [{"message": {"content": "${SUMMARY.replaceAll("\n", "\\n")}"}}], "usage": null}`,
      ],
      [
        "usage list",
        `{"choices": [{"message": {"content": "${SUMMARY.replaceAll("\n", "\\n")}"}}], "usage": [1]}`,
      ],
      ["not an object", "[1]"],
      ...FORMS.map(([label, f]): [string, string] => [
        `choices=${label}`,
        f === "" ? "{}" : `{"choices": ${f}}`,
      ]),
      ...FORMS.map(([label, f]): [string, string] => [
        `message=${label}`,
        f === "" ? '{"choices": [{}]}' : `{"choices": [{"message": ${f}}]}`,
      ]),
      ...FORMS.map(([label, f]): [string, string] => [
        `content=${label}`,
        f === "" ? '{"choices": [{"message": {}}]}' : `{"choices": [{"message": {"content": ${f}}}]}`,
      ]),
      ["content parts", `{"choices": [{"message": {"content": [{"type": "text", "text": "x"}]}}]}`],
      ["choice not an object", '{"choices": ["x"]}'],
    ];
    const rows: [string, string][] = [];
    const restore = surchargerConfig({ COMPRESSION_ENDPOINT_URL: endpoint, COMPRESSION_ENDPOINT_MODEL: "m" });
    try {
      for (const [label, body] of forms) {
        reply = body;
        usages.length = 0;
        const h = list(await decoded(HISTORY));
        const [, stats] = await maybeCompressConversation(h, {
          llamaChatFn: async () => ["", null],
          manual: true,
        });
        const reason =
          typeof stats["reason"] === "string" ? stats["reason"] : `compressed=${show(stats["compressed"])}`;
        rows.push([label, `${reason} ¦ ${usages.join(",")}`]);
      }
    } finally {
      restore();
    }
    pin("reply", grouped(rows), EXPECTED["reply"]);
  });
});

// Outcomes of the code under test, written as literals.
const EXPECTED: Record<string, unknown> = {
  "ser.toolCalls": [
    [
      [
        "absent",
        "null",
        '""',
        '"c1"',
        "0",
        "7",
        "1.0",
        "0.0",
        "2^64",
        "NaN",
        "true",
        "false",
        "[]",
        "{}",
        '{"a": 1}',
      ],
      "[USER] q\n[ASSISTANT] a\n[TOOL:tool] r ¦ [] ¦ [2,2,2]",
    ],
    [['["c1"]'], "[USER] q\n[ASSISTANT→TOOL] ?()\n[ASSISTANT] a\n[TOOL:tool] r ¦ [] ¦ [2,2,2]"],
  ],
  "ser.ids": [
    [
      ["absent", "null", '""', "0", "1.0", "0.0", "NaN", "true", "false", "[]", '["c1"]', "{}", '{"a": 1}'],
      '[USER] q\n[ASSISTANT→TOOL] read_file({"path": "a"})\n[ASSISTANT→TOOL] write_file(path=b — arguments 13 chars omitted, see ARTIFACTS v=1)\n[TOOL:tool] {"ok": true} ¦ [{"op":"write_file","path":"b","sizeChars":13,"ok":null}] ¦ [2,2,2]',
    ],
    [
      ['"c1"', "7", "2^64"],
      '[USER] q\n[ASSISTANT→TOOL] read_file({"path": "a"})\n[ASSISTANT→TOOL] write_file(path=b — arguments 13 chars omitted, see ARTIFACTS v=1)\n[TOOL:write_file] {"ok": true} ¦ [{"op":"write_file","path":"b","sizeChars":13,"ok":true}] ¦ [2,2,2]',
    ],
  ],
  "ser.name": [
    [
      [
        "absent",
        "null",
        "0",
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
      '[USER] q\n[ASSISTANT→TOOL] ?({"path": "a"})\n[TOOL:tool] r ¦ [] ¦ [2,2,2]',
    ],
    [['""'], '[USER] q\n[ASSISTANT→TOOL] ({"path": "a"})\n[TOOL:tool] r ¦ [] ¦ [2,2,2]'],
    [['"c1"'], '[USER] q\n[ASSISTANT→TOOL] c1({"path": "a"})\n[TOOL:c1] r ¦ [] ¦ [2,2,2]'],
  ],
  "ser.function": [
    [
      [
        "absent",
        "null",
        '""',
        '"c1"',
        "0",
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
      "[USER] q\n[ASSISTANT→TOOL] ?()\n[TOOL:tool] r ¦ [] ¦ [2,2,2]",
    ],
  ],
  "ser.arguments": [
    [
      ["absent", "null", '""', "0", "7", "1.0", "0.0", "2^64", "NaN", "true", "false", "[]", '["c1"]'],
      "[USER] q\n[ASSISTANT→TOOL] read_file()\n[ASSISTANT→TOOL] write_file() ¦ [] ¦ [2,2,1]",
    ],
    [['"c1"'], "[USER] q\n[ASSISTANT→TOOL] read_file(c1)\n[ASSISTANT→TOOL] write_file(c1) ¦ [] ¦ [2,2,1]"],
    [["{}"], "[USER] q\n[ASSISTANT→TOOL] read_file({})\n[ASSISTANT→TOOL] write_file({}) ¦ [] ¦ [2,2,1]"],
    [
      ['{"a": 1}'],
      '[USER] q\n[ASSISTANT→TOOL] read_file({"a":1})\n[ASSISTANT→TOOL] write_file({"a":1}) ¦ [] ¦ [2,2,1]',
    ],
  ],
  "ser.path": [
    [["absent"], "[USER] q\n[ASSISTANT→TOOL] write_file({}) ¦ [] ¦ [2,2,1]"],
    [
      ["null"],
      '[USER] q\n[ASSISTANT→TOOL] write_file({"path":null,"paths":null,"name":null,"repo":null}) ¦ [] ¦ [2,2,1]',
    ],
    [
      ['""'],
      '[USER] q\n[ASSISTANT→TOOL] write_file({"path":"","paths":"","name":"","repo":""}) ¦ [] ¦ [2,2,1]',
    ],
    [
      ['"c1"'],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=c1:c1 — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"c1:c1","sizeChars":50,"ok":null}] ¦ [2,2,1]',
    ],
    [["0"], '[USER] q\n[ASSISTANT→TOOL] write_file({"path":0,"paths":0,"name":0,"repo":0}) ¦ [] ¦ [2,2,1]'],
    [
      ["7"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=7:7 — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"7:7","sizeChars":38,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["1.0"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=1.0:1.0 — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"1.0:1.0","sizeChars":46,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["0.0"],
      '[USER] q\n[ASSISTANT→TOOL] write_file({"path":0.0,"paths":0.0,"name":0.0,"repo":0.0}) ¦ [] ¦ [2,2,1]',
    ],
    [
      ["2^64"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=18446744073709551616:18446744073709551616 — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"18446744073709551616:18446744073709551616","sizeChars":114,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["NaN"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=nan:nan — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"nan:nan","sizeChars":50,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["true"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=True:True — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"True:True","sizeChars":50,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["false"],
      '[USER] q\n[ASSISTANT→TOOL] write_file({"path":false,"paths":false,"name":false,"repo":false}) ¦ [] ¦ [2,2,1]',
    ],
    [
      ["[]"],
      '[USER] q\n[ASSISTANT→TOOL] write_file({"path":[],"paths":[],"name":[],"repo":[]}) ¦ [] ¦ [2,2,1]',
    ],
    [
      ['["c1"]'],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=[\'c1\']:[\'c1\'] — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"[\'c1\']:[\'c1\']","sizeChars":58,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["{}"],
      '[USER] q\n[ASSISTANT→TOOL] write_file({"path":{},"paths":{},"name":{},"repo":{}}) ¦ [] ¦ [2,2,1]',
    ],
    [
      ['{"a": 1}'],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path={\'a\': 1}:{\'a\': 1} — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"{\'a\': 1}:{\'a\': 1}","sizeChars":62,"ok":null}] ¦ [2,2,1]',
    ],
  ],
  "ser.pathList": [
    [
      ["absent"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=b — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"b","sizeChars":15,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["null"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path= (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":" (+1)","sizeChars":20,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ['""', "[]", "{}"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path= (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":" (+1)","sizeChars":18,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ['"c1"'],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=c1 (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"c1 (+1)","sizeChars":20,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["0"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path= (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":" (+1)","sizeChars":17,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["7"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=7 (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"7 (+1)","sizeChars":17,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["1.0"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=1.0 (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"1.0 (+1)","sizeChars":19,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["0.0"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path= (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":" (+1)","sizeChars":19,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["2^64"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=18446744073709551616 (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"18446744073709551616 (+1)","sizeChars":36,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["NaN"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=nan (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"nan (+1)","sizeChars":20,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["true"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=True (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"True (+1)","sizeChars":20,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ["false"],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path= (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":" (+1)","sizeChars":21,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ['["c1"]'],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path=[\'c1\'] (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"[\'c1\'] (+1)","sizeChars":22,"ok":null}] ¦ [2,2,1]',
    ],
    [
      ['{"a": 1}'],
      '[USER] q\n[ASSISTANT→TOOL] write_file(path={\'a\': 1} (+1) — arguments 0 chars omitted, see ARTIFACTS v=1) ¦ [{"op":"write_file","path":"{\'a\': 1} (+1)","sizeChars":23,"ok":null}] ¦ [2,2,1]',
    ],
  ],
  "ser.toolName": [
    [
      [
        "absent",
        "null",
        '""',
        "0",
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
      "[USER] q\n[ASSISTANT→TOOL] read_file({})\n[TOOL:read_file] r ¦ [] ¦ [2,2,2]",
    ],
    [['"c1"'], "[USER] q\n[ASSISTANT→TOOL] read_file({})\n[TOOL:c1] r ¦ [] ¦ [2,2,2]"],
  ],
  "ser.content": [
    [
      [
        "absent",
        "null",
        '""',
        "0",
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
      "[USER] \n[ASSISTANT] \n[TOOL:tool]  ¦ [] ¦ [2,2,3]",
    ],
    [['"c1"'], "[USER] c1\n[ASSISTANT] c1\n[TOOL:tool] c1 ¦ [] ¦ [2,2,3]"],
  ],
  "ser.role": [
    [
      [
        "absent",
        "null",
        '""',
        '"c1"',
        "0",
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
      "[USER] q ¦ [] ¦ [1,2,0]",
    ],
  ],
  "ser.afterResult": [
    [
      ["absent", "null", "[]"],
      "[USER] q\n[ASSISTANT→TOOL] read_file({})\n[TOOL:read_file] r\n[ASSISTANT] a\n[USER] q2 ¦ [] ¦ [3,3,4]",
    ],
    [
      ['""', '"c1"', "0", "7", "1.0", "0.0", "2^64", "NaN", "true", "false", "{}", '{"a": 1}'],
      "[USER] q\n[ASSISTANT→TOOL] read_file({})\n[TOOL:read_file] r\n[ASSISTANT] a\n[USER] q2 ¦ [] ¦ [4,4,4]",
    ],
    [
      ['["c1"]'],
      "[USER] q\n[ASSISTANT→TOOL] read_file({})\n[TOOL:read_file] r\n[ASSISTANT→TOOL] ?()\n[ASSISTANT] a\n[USER] q2 ¦ [] ¦ [4,4,4]",
    ],
  ],
  mixedIds: [
    '[USER] q\n[ASSISTANT→TOOL] write_file(path=b — arguments 13 chars omitted, see ARTIFACTS v=1)\n[TOOL:write_file] {"ok": true}',
    '[{"op":"write_file","path":"b","sizeChars":13,"ok":true}]',
  ],
  entry: [
    [
      [
        "absent",
        "null",
        '""',
        '"c1"',
        "0",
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
      "[] ¦ [2,2,1]",
    ],
  ],
  split: [
    [
      [
        "absent",
        "null",
        '""',
        '"c1"',
        "0",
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
      '[0,4,1,1] ¦ [{"role":"user","content":"[SYSTEM] Earlier turns of this conversation were summarized or trimmed to fit the context window. Continue from there.","_ephemeral":true}]',
    ],
  ],
  "state.read": [
    [
      ["meta"],
      '{"round":2,"covered_turns":5,"summary_xml":"summary text","ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}',
    ],
    [["no meta"], '{"round":1,"covered_turns":0,"summary_xml":"summary text","ledger_block":""}'],
    [
      [
        "non-ASCII digits",
        "huge digits",
        "no end marker",
        "parts",
        "null",
        '""',
        "0",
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
      "null",
    ],
    [["round 0"], '{"round":0,"covered_turns":0,"summary_xml":"summary text","ledger_block":""}'],
  ],
  "state.apply": [
    [
      ["summary_xml=absent"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ["summary_xml=null"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":null,"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ['summary_xml=""'],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"","round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ['summary_xml="c1"'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nc1\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"c1","round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["summary_xml=0"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":0,"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ["summary_xml=7"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":7,"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ["summary_xml=1.0"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":1.0,"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ["summary_xml=0.0"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":0.0,"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ["summary_xml=2^64"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":18446744073709551616,"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [["summary_xml=NaN", "round=NaN", "covered_turns=NaN", "ledger_block=NaN"], "<RangeError>"],
    [
      ["summary_xml=true"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":true,"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ["summary_xml=false"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":false,"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ["summary_xml=[]"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":[],"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ['summary_xml=["c1"]'],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":["c1"],"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ["summary_xml={}"],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":{},"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ['summary_xml={"a": 1}'],
      '[[{"role":"system","content":"S"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":{"a":1},"round":2,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"}]',
    ],
    [
      ["round=absent"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round=null"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":null,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ['round=""'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":"","covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ['round="c1"'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":"c1","covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round=0"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=0 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":0,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round=7"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=7 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":7,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round=1.0"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":1.0,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round=0.0"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":0.0,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round=2^64"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":18446744073709551616,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round=true"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":true,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round=false"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":false,"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round=[]"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":[],"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ['round=["c1"]'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":["c1"],"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["round={}"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":{},"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ['round={"a": 1}'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=1 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":{"a":1},"covered_turns":1,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["covered_turns=absent"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["covered_turns=null"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":null,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ['covered_turns=""'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":"","ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ['covered_turns="c1"'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":"c1","ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["covered_turns=0"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":0,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["covered_turns=7"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=7]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 7 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":7,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":true,"applied_drop_turns":3}]',
    ],
    [
      ["covered_turns=1.0"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1.0,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["covered_turns=0.0"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":0.0,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["covered_turns=2^64"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":18446744073709551616,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["covered_turns=true"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":true,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["covered_turns=false"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":false,"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["covered_turns=[]"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":[],"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ['covered_turns=["c1"]'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":["c1"],"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["covered_turns={}"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":{},"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ['covered_turns={"a": 1}'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=0]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 0 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\n[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]"},{"role":"user","content":"q"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":{"a":1},"ledger_block":"[ARTIFACTS v=1]\\n- write_file a.txt (3 chars, ok)\\n[/ARTIFACTS]","applied_drop":false,"applied_drop_turns":0}]',
    ],
    [
      ["ledger_block=absent"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block=null"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":null,"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ['ledger_block=""'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":"","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ['ledger_block="c1"'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)\\n\\nc1"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":"c1","applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block=0"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":0,"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block=7"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":7,"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block=1.0"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":1.0,"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block=0.0"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":0.0,"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block=2^64"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":18446744073709551616,"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block=true"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":true,"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block=false"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":false,"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block=[]"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":[],"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ['ledger_block=["c1"]'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":["c1"],"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ["ledger_block={}"],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":{},"applied_drop":true,"applied_drop_turns":1}]',
    ],
    [
      ['ledger_block={"a": 1}'],
      '[[{"role":"system","content":"S"},{"role":"system","content":"[COMPRESSION_META v=1 round=2 covered_turns=1]\\n[COMPRESSED_SUMMARY_V1]\\nsummary\\n[/COMPRESSED_SUMMARY_V1]\\n\\n(Compressed memory of 1 earlier turns. The facts above are the source of truth for that period. The messages that follow are the most recent, up-to-date ones.)"},{"role":"assistant","content":"a"},{"role":"user","content":"q2"},{"role":"assistant","content":"a2"}],{"summary_xml":"summary","round":2,"covered_turns":1,"ledger_block":{"a":1},"applied_drop":true,"applied_drop_turns":1}]',
    ],
  ],
  writer: {
    serialised: "161a43e84b670231",
    ledger:
      '[{"op":"write_file","path":"b.txt","sizeChars":30,"ok":true},{"op":"write_file","path":"f0.txt","sizeChars":37,"ok":true},{"op":"write_file","path":"f1.txt","sizeChars":37,"ok":true},{"op":"write_file","path":"f2.txt","sizeChars":37,"ok":true},{"op":"write_file","path":"f3.txt","sizeChars":37,"ok":true},{"op":"write_file","path":"f4.txt","sizeChars":37,"ok":true},{"op":"write_file","path":"f5.txt","sizeChars":37,"ok":true}]',
    result:
      'c8dd574698c2704b ¦ 7148b90a1ccd6df7 ¦ {"compressed":true,"turns_compressed":11,"messages_before":31,"messages_after":10,"chars_before":2707,"chars_after":1498,"tokens_before":6225,"tokens_after":1638,"tokens_saved":4587,"tokens_estimated":false,"ratio":0.553,"had_previous_summary":false,"summary_coerced":false,"model_used":"m","path":"self","duration_ms":0,"ledger_block":"[ARTIFACTS v=1]\\n- write_file b.txt (30 chars, ok)\\n- write_file f0.txt (37 chars, ok)\\n- write_file f1.txt (37 chars, ok)\\n- write_file f2.txt (37 chars, ok)\\n- write_file f3.txt (37 chars, ok)\\n[/ARTIFACTS]","target_after_tokens":0,"target_reached":true,"zone_tokens":0,"defer_retry":false,"round":1,"max_rounds":3,"new_state":{"round":1,"covered_turns":11,"summary_xml":"## Context\\nThe user asked six questions; files f0 to f5 were written.\\n## Next\\nNothing.","turns_compressed":11,"ledger_block":"[ARTIFACTS v=1]\\n- write_file b.txt (30 chars, ok)\\n- write_file f0.txt (37 chars, ok)\\n- write_file f1.txt (37 chars, ok)\\n- write_file f2.txt (37 chars, ok)\\n- write_file f3.txt (37 chars, ok)\\n[/ARTIFACTS]"}} ¦ 8ccf8fdad223cc88',
  },
  prevState: [
    [
      [
        "round=absent",
        "applied_drop_turns=absent",
        "applied_drop_turns=null",
        'applied_drop_turns=""',
        'applied_drop_turns="c1"',
        "applied_drop_turns=0",
        "applied_drop_turns=1.0",
        "applied_drop_turns=0.0",
        "applied_drop_turns=2^64",
        "applied_drop_turns=NaN",
        "applied_drop_turns=true",
        "applied_drop_turns=false",
        "applied_drop_turns=[]",
        'applied_drop_turns=["c1"]',
        "applied_drop_turns={}",
        'applied_drop_turns={"a": 1}',
        "covered_turns=absent",
      ],
      '{"compressed":true,"turns_compressed":11,"messages_before":31,"messages_after":10,"chars_before":2707,"chars_after":1498,"tokens_before":6225,"tokens_after":1638,"tokens_saved":4587,"tokens_estimated":false,"ratio":0.553,"had_previous_summary":false,"summary_coerced":false,"model_used":"m","path":"self","duration_ms":0,"ledger_block":"[ARTIFACTS v=1]\\n- write_file b.txt (30 chars, ok)\\n- write_file f0.txt (37 chars, ok)\\n- write_file f1.txt (37 chars, ok)\\n- write_file f2.txt (37 chars, ok)\\n- write_file f3.txt (37 chars, ok)\\n[/ARTIFACTS]","target_after_tokens":0,"target_reached":true,"zone_tokens":0,"defer_retry":false,"round":1,"max_rounds":3,"new_state":{"round":1,"covered_turns":11,"summary_xml":"## Context\\nThe user asked six questions; files f0 to f5 were written.\\n## Next\\nNothing.","turns_compressed":11,"ledger_block":"[ARTIFACTS v=1]\\n- write_file b.txt (30 chars, ok)\\n- write_file f0.txt (37 chars, ok)\\n- write_file f1.txt (37 chars, ok)\\n- write_file f2.txt (37 chars, ok)\\n- write_file f3.txt (37 chars, ok)\\n[/ARTIFACTS]"}}',
    ],
    [
      [
        "round=null",
        'round=""',
        'round="c1"',
        "round=0",
        "round=1.0",
        "round=0.0",
        "round=2^64",
        "round=NaN",
        "round=true",
        "round=false",
        "round=[]",
        'round=["c1"]',
        "round={}",
        'round={"a": 1}',
        "covered_turns=null",
        'covered_turns=""',
        'covered_turns="c1"',
        "covered_turns=0",
        "covered_turns=7",
        "covered_turns=1.0",
        "covered_turns=0.0",
        "covered_turns=2^64",
        "covered_turns=NaN",
        "covered_turns=true",
        "covered_turns=false",
        "covered_turns=[]",
        'covered_turns=["c1"]',
        "covered_turns={}",
        'covered_turns={"a": 1}',
      ],
      '{"compressed":true,"turns_compressed":11,"messages_before":31,"messages_after":10,"chars_before":2707,"chars_after":1498,"tokens_before":6225,"tokens_after":1638,"tokens_saved":4587,"tokens_estimated":false,"ratio":0.553,"had_previous_summary":false,"summary_coerced":false,"model_used":"m","path":"self","duration_ms":0,"ledger_block":"[ARTIFACTS v=1]\\n- write_file b.txt (30 chars, ok)\\n- write_file f0.txt (37 chars, ok)\\n- write_file f1.txt (37 chars, ok)\\n- write_file f2.txt (37 chars, ok)\\n- write_file f3.txt (37 chars, ok)\\n[/ARTIFACTS]","target_after_tokens":0,"target_reached":true,"zone_tokens":0,"defer_retry":false,"round":1,"max_rounds":3,"new_state":{"round":1,"covered_turns":13,"summary_xml":"## Context\\nThe user asked six questions; files f0 to f5 were written.\\n## Next\\nNothing.","turns_compressed":11,"ledger_block":"[ARTIFACTS v=1]\\n- write_file b.txt (30 chars, ok)\\n- write_file f0.txt (37 chars, ok)\\n- write_file f1.txt (37 chars, ok)\\n- write_file f2.txt (37 chars, ok)\\n- write_file f3.txt (37 chars, ok)\\n[/ARTIFACTS]"}}',
    ],
    [["round=7"], '{"compressed":false,"reason":"max_rounds_reached","round":7,"max":3}'],
    [
      ["applied_drop_turns=7"],
      '{"compressed":true,"turns_compressed":11,"messages_before":31,"messages_after":10,"chars_before":2707,"chars_after":1498,"tokens_before":6225,"tokens_after":1638,"tokens_saved":4587,"tokens_estimated":false,"ratio":0.553,"had_previous_summary":false,"summary_coerced":false,"model_used":"m","path":"self","duration_ms":0,"ledger_block":"[ARTIFACTS v=1]\\n- write_file b.txt (30 chars, ok)\\n- write_file f0.txt (37 chars, ok)\\n- write_file f1.txt (37 chars, ok)\\n- write_file f2.txt (37 chars, ok)\\n- write_file f3.txt (37 chars, ok)\\n[/ARTIFACTS]","target_after_tokens":0,"target_reached":true,"zone_tokens":0,"defer_retry":false,"round":1,"max_rounds":3,"new_state":{"round":1,"covered_turns":18,"summary_xml":"## Context\\nThe user asked six questions; files f0 to f5 were written.\\n## Next\\nNothing.","turns_compressed":11,"ledger_block":"[ARTIFACTS v=1]\\n- write_file b.txt (30 chars, ok)\\n- write_file f0.txt (37 chars, ok)\\n- write_file f1.txt (37 chars, ok)\\n- write_file f2.txt (37 chars, ok)\\n- write_file f3.txt (37 chars, ok)\\n[/ARTIFACTS]"}}',
    ],
  ],
  reply: [
    [["normal"], 'compressed=true ¦ {"prompt_tokens":9}'],
    [["no usage", "usage null", "usage list"], "compressed=true ¦ {}"],
    [["not an object"], "llm_error: summariser reply: the body is not an object ¦ "],
    [["choices=absent", "choices=null", "choices=[]"], "summary_too_short ¦ null"],
    [
      [
        'choices=""',
        'choices="c1"',
        "choices=0",
        "choices=7",
        "choices=1.0",
        "choices=0.0",
        "choices=2^64",
        "choices=NaN",
        "choices=true",
        "choices=false",
        "choices={}",
        'choices={"a": 1}',
      ],
      "llm_error: summariser reply: the choices are not a list ¦ ",
    ],
    [
      ['choices=["c1"]', "choice not an object"],
      "llm_error: summariser reply: the choice is not an object ¦ ",
    ],
    [
      [
        "message=absent",
        "message=null",
        "message={}",
        'message={"a": 1}',
        "content=absent",
        "content=null",
        'content=""',
        'content="c1"',
        "content=[]",
      ],
      "summary_too_short ¦ {}",
    ],
    [
      [
        'message=""',
        'message="c1"',
        "message=0",
        "message=7",
        "message=1.0",
        "message=0.0",
        "message=2^64",
        "message=NaN",
        "message=true",
        "message=false",
        "message=[]",
        'message=["c1"]',
      ],
      "llm_error: summariser reply: the message is not an object ¦ ",
    ],
    [
      [
        "content=0",
        "content=7",
        "content=1.0",
        "content=0.0",
        "content=2^64",
        "content=NaN",
        "content=true",
        "content=false",
        'content=["c1"]',
        "content={}",
        'content={"a": 1}',
        "content parts",
      ],
      "llm_error: summariser reply: the content is not text ¦ ",
    ],
  ],
};
