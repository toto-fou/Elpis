// SPDX-License-Identifier: MIT
/** apps/core/test/turn/native-forms-characterization.test.ts — how a turn reads values of unknown shape: the fields of its request body, the cursor of a followed run, run ids, stream lines, and the comparisons of client messages with the stored ones, form by form. */
import "../moteur-environnement";

import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeUserSettings } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { upsertChat } from "../../src/chat/stockage";
import { invalidateCache } from "../../src/llm/acces-moteurs";
import { brancherLlm } from "../../src/llm/branchement";
import { handoverRebaselineOk } from "../../src/turn/admission";
import { viderEtatPourTests } from "../../src/turn/etat";
import { retirerFichiersJoints } from "../../src/turn/fichiers-joints";
import { graftStoppedTurnState, mergePrevSegmentLists, resumeInstruction } from "../../src/turn/historique";
import { reglerJournalPourTests, RunJournal, safeRunId } from "../../src/turn/journal-run";
import { ligneNdjson } from "../../src/turn/ndjson";
import { admettreTour } from "../../src/turn/ouverture";
import { mergeContinueMetrics } from "../../src/turn/persistance";
import { prepareTurn } from "../../src/turn/preparation";
import { preparerSuivi } from "../../src/turn/suivi-run";
import { parseTurnBody } from "../../src/turn/turn-body-schema";

const dump = (v: unknown): string => JSON.stringify(v) ?? "undefined";
const failure = (e: unknown): string =>
  e instanceof HttpError
    ? `HttpError ${e.statusCode} ${dump(e.detail)}`
    : e instanceof Error
      ? `${e.name}: ${e.message}`
      : `throws ${String(e)}`;
const outcome = (f: () => unknown): string => {
  try {
    return dump(f());
  } catch (e) {
    return failure(e);
  }
};
/** JSON values a request body field can hold, labelled; `absent` leaves the key out. */
const FORMS: [string, unknown][] = [
  ["absent", undefined],
  ["null", null],
  ["true", true],
  ["false", false],
  ["0", 0],
  ["1", 1],
  ["1.5", 1.5],
  ['"1"', "1"],
  ['""', ""],
  ['"x"', "x"],
  ['"false"', "false"],
  ["[]", []],
  ['["a"]', ["a"]],
  ["{}", {}],
  ['{"k":1}', { k: 1 }],
];
const withKey = (base: Dict, key: string, v: unknown): Dict =>
  v === undefined ? base : { ...base, [key]: v };

describe("the request body of a turn", () => {
  let t: BaseDeTest;
  let dir = "";
  let restore: () => void;
  let n = 0;
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 29, 12));
    dir = mkdtempSync(join(tmpdir(), "elpis-turn-body-char-"));
    restore = surchargerConfig({ DB_PATH: join(dir, "user_db", "app.db") });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    brancherLlm(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice','s','h',0,0)",
    );
    invalidateCache(t.base);
    await mergeUserSettings(
      t.base,
      1,
      (r) =>
        void Object.assign(r, {
          enable_mcp: true,
          memory_enabled: false,
          agents_enabled: false,
          mcp_servers: [],
        }),
    );
  });
  afterAll(async () => {
    vi.useRealTimers();
    restore();
    invalidateCache(t.base);
    await t.fermer();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The plan of a turn opened with `data` on a new chat, or its refusal. */
  const plan = async (
    data: Dict,
    read: (p: Awaited<ReturnType<typeof prepareTurn>>[0]) => unknown,
  ): Promise<string> => {
    const chat = `b${(n += 1)}`;
    await upsertChat(t.base, 1, chat, "T", [], 1_700_000_000);
    try {
      const [p] = await prepareTurn(
        { base: t.base },
        parseTurnBody({ messages: [{ role: "user", content: "x" }], ...data }),
        1,
        chat,
      );
      return dump(read(p));
    } catch (e) {
      return failure(e);
    }
  };

  it("thinking_mode, is_continue and ephemeral, then resumable, in each form", async () => {
    // F3.3: a flag is a JSON boolean, absent or null; any other form is refused (400).
    const rows: string[] = [];
    for (const [l, v] of FORMS) {
      const data: Dict = {};
      for (const k of ["thinking_mode", "is_continue", "ephemeral"]) Object.assign(data, withKey({}, k, v));
      const flags = await plan(data, (p) => [p.thinkingMode, p.isContinue, p.ephemeral]);
      rows.push(`${l} -> ${flags} resumable=${await plan(withKey({}, "resumable", v), (p) => p.resumable)}`);
    }
    expect(rows).toStrictEqual([
      "absent -> [false,false,false] resumable=false",
      "null -> [false,false,false] resumable=false",
      "true -> [true,true,true] resumable=true",
      "false -> [false,false,false] resumable=false",
      '0 -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '1 -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '1.5 -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '"1" -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '"" -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '"x" -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '"false" -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '[] -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '["a"] -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '{} -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
      '{"k":1} -> HttpError 400 "thinking_mode doit être un booléen" resumable=HttpError 400 "resumable doit être un booléen"',
    ]);
  });

  it("connector_id in each form: the default engine, or the refusal of a connector that does not exist", async () => {
    // F3.3: a safe integer or plain integer text names a connector; true, 1.5, "1_0" and other digits give the default engine, traced.
    const rows: string[] = [];
    const forms: [string, unknown][] = [
      ...FORMS,
      ['"0"', "0"],
      ['" 5 "', " 5 "],
      ['"5.0"', "5.0"],
      ["5.0 as 5", 5],
      ["-2", -2],
    ];
    for (const [l, v] of forms)
      rows.push(`${l} -> ${await plan(withKey({}, "connector_id", v), (p) => p.target.isDefault)}`);
    expect(rows).toStrictEqual([
      "absent -> true",
      "null -> true",
      "true -> true",
      "false -> true",
      "0 -> true",
      '1 -> HttpError 409 {"code":"engine_unavailable","reason":"missing","message":"Le serveur sélectionné n\'existe plus."}',
      "1.5 -> true",
      '"1" -> HttpError 409 {"code":"engine_unavailable","reason":"missing","message":"Le serveur sélectionné n\'existe plus."}',
      '"" -> true',
      '"x" -> true',
      '"false" -> true',
      "[] -> true",
      '["a"] -> true',
      "{} -> true",
      '{"k":1} -> true',
      '"0" -> true',
      '" 5 " -> HttpError 409 {"code":"engine_unavailable","reason":"missing","message":"Le serveur sélectionné n\'existe plus."}',
      '"5.0" -> true',
      '5.0 as 5 -> HttpError 409 {"code":"engine_unavailable","reason":"missing","message":"Le serveur sélectionné n\'existe plus."}',
      '-2 -> HttpError 409 {"code":"engine_unavailable","reason":"key","message":"Le serveur sélectionné est illisible (clé)."}',
    ]);
  });

  it("messages in each form", async () => {
    // F3.3: messages that are not a list are refused by the body schema ("messages doit être une liste"), "" and {} included.
    const rows: string[] = [];
    for (const [l, v] of FORMS) {
      const data: Dict = withKey({}, "messages", v);
      const chat = `m${(n += 1)}`;
      try {
        const [p] = await prepareTurn({ base: t.base }, parseTurnBody(data), 1, chat);
        rows.push(`${l} -> ${dump(p.msgsForLlm.filter((m) => m["role"] !== "system").length)}`);
      } catch (e) {
        rows.push(`${l} -> ${failure(e)}`);
      }
    }
    expect(rows).toStrictEqual([
      'absent -> HttpError 400 "messages: aucun message valide dans le payload"',
      'null -> HttpError 400 "messages: aucun message valide dans le payload"',
      'true -> HttpError 400 "messages doit être une liste"',
      'false -> HttpError 400 "messages doit être une liste"',
      '0 -> HttpError 400 "messages doit être une liste"',
      '1 -> HttpError 400 "messages doit être une liste"',
      '1.5 -> HttpError 400 "messages doit être une liste"',
      '"1" -> HttpError 400 "messages doit être une liste"',
      '"" -> HttpError 400 "messages doit être une liste"',
      '"x" -> HttpError 400 "messages doit être une liste"',
      '"false" -> HttpError 400 "messages doit être une liste"',
      '[] -> HttpError 400 "messages: aucun message valide dans le payload"',
      '["a"] -> HttpError 400 "messages: aucun message valide dans le payload"',
      '{} -> HttpError 400 "messages doit être une liste"',
      '{"k":1} -> HttpError 400 "messages doit être une liste"',
    ]);
  });

  it("id and manifest of a posted server in each form", async () => {
    // F3.3: a server id is non-empty text or a finite number other than 0; a manifest is non-empty text.
    const rows: string[] = [];
    for (const [l, v] of FORMS) {
      rows.push(
        `id=${l} -> ${await plan({ active_mcp_servers: [withKey({}, "id", v)] }, (p) => p.uiExtIds)}`,
      );
      rows.push(
        `manifest=${l} -> ${await plan({ active_mcp_servers: [withKey({}, "manifest", v)] }, (p) => p.uiExtIds)}`,
      );
    }
    expect(rows).toStrictEqual([
      "id=absent -> []",
      "manifest=absent -> []",
      "id=null -> []",
      "manifest=null -> []",
      "id=true -> []",
      "manifest=true -> []",
      "id=false -> []",
      "manifest=false -> []",
      "id=0 -> []",
      "manifest=0 -> []",
      'id=1 -> ["ext:1"]',
      "manifest=1 -> []",
      'id=1.5 -> ["ext:1.5"]',
      "manifest=1.5 -> []",
      'id="1" -> ["ext:1"]',
      'manifest="1" -> ["mf:1"]',
      'id="" -> []',
      'manifest="" -> []',
      'id="x" -> ["ext:x"]',
      'manifest="x" -> ["mf:x"]',
      'id="false" -> ["ext:false"]',
      'manifest="false" -> ["mf:false"]',
      "id=[] -> []",
      "manifest=[] -> []",
      'id=["a"] -> []',
      'manifest=["a"] -> []',
      "id={} -> []",
      "manifest={} -> []",
      'id={"k":1} -> []',
      'manifest={"k":1} -> []',
    ]);
  });

  it("chat_id in each form", async () => {
    // F3.3: the body schema refuses a chat_id that is not text (400); text is trimmed of \p{White_Space}.
    const rows: string[] = [];
    const forms: [string, unknown][] = [...FORMS, ['" c1 "', " c1 "]];
    for (const [l, v] of forms) {
      try {
        rows.push(
          `${l} -> ${dump(await admettreTour({ base: t.base }, 1, parseTurnBody(withKey({}, "chat_id", v))))}`,
        );
      } catch (e) {
        rows.push(`${l} -> ${failure(e)}`);
      }
    }
    expect(rows).toStrictEqual([
      'absent -> ""',
      'null -> ""',
      'true -> HttpError 400 "chat_id doit être un texte"',
      'false -> HttpError 400 "chat_id doit être un texte"',
      '0 -> HttpError 400 "chat_id doit être un texte"',
      '1 -> HttpError 400 "chat_id doit être un texte"',
      '1.5 -> HttpError 400 "chat_id doit être un texte"',
      '"1" -> "1"',
      '"" -> ""',
      '"x" -> "x"',
      '"false" -> "false"',
      '[] -> HttpError 400 "chat_id doit être un texte"',
      '["a"] -> HttpError 400 "chat_id doit être un texte"',
      '{} -> HttpError 400 "chat_id doit être un texte"',
      '{"k":1} -> HttpError 400 "chat_id doit être un texte"',
      '" c1 " -> "c1"',
    ]);
  });
});

describe("following a run", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "elpis-follow-char-"));
    chmodSync(dir, 0o700);
    reglerJournalPourTests({
      dossier: join(dir, "runs"),
      flushIntervalS: 1e9,
      balayage: false,
      maintenant: () => 1_700_000_000,
    });
  });
  afterAll(() => {
    reglerJournalPourTests(null);
    viderEtatPourTests();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the first sequence number asked by `from`, in each form", async () => {
    // F3.3: plain ASCII digits (sign allowed, \p{White_Space} trimmed); "1_2" and other digits read as 0.
    const j = new RunJournal(1, "s1", "r1");
    await j.open({ chat_id: "s1" });
    await j.flush();
    const forms = [
      null,
      "",
      "12",
      " 12 ",
      "+12",
      "-3",
      "1_2",
      "１２",
      "١٢",
      "12.5",
      "1e2",
      "abc",
      "0x10",
      "99999999999999999999",
    ];
    expect(
      forms.map((f) => `${dump(f)} -> ${outcome(() => preparerSuivi(1, "s1", null, f).fromSeq)}`),
    ).toStrictEqual([
      "null -> 0",
      '"" -> 0',
      '"12" -> 12',
      '" 12 " -> 12',
      '"+12" -> 12',
      '"-3" -> 0',
      '"1_2" -> 0',
      '"１２" -> 0',
      '"١٢" -> 0',
      '"12.5" -> 0',
      '"1e2" -> 0',
      '"abc" -> 0',
      '"0x10" -> 0',
      '"99999999999999999999" -> 100000000000000000000',
    ]);
  });

  it("run ids keep letters and digits only", () => {
    // A run id names a folder of existing runs: letters and digits of Unicode 15.1 only (a letter added since, here U+1C89 of Unicode 16, is left out).
    const ids: unknown[] = ["abc-123", "é_ñ", "١٢", "\u1c89x", "\u{1F600}a", "a".repeat(40), 5, null, ["x"]];
    expect(ids.map((i) => `${dump(i)} -> ${dump(safeRunId(i))}`)).toStrictEqual([
      '"abc-123" -> "abc123"',
      '"é_ñ" -> "éñ"',
      '"١٢" -> "١٢"',
      '"\u1c89x" -> "x"',
      '"😀a" -> "a"',
      '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" -> "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
      '5 -> ""',
      'null -> ""',
      '["x"] -> ""',
    ]);
  });

  it("a stream line", () => {
    // F3.3: compact JSON by JSON.stringify.
    const events: unknown[] = [
      { type: "content_token", content: "é" },
      { type: "x", a: [1, { b: null }], f: 1.5, n: -0 },
      { type: "\u2028" },
    ];
    expect(events.map((e) => outcome(() => ligneNdjson(e)))).toStrictEqual([
      '"{\\"type\\":\\"content_token\\",\\"content\\":\\"é\\"}\\n"',
      '"{\\"type\\":\\"x\\",\\"a\\":[1,{\\"b\\":null}],\\"f\\":1.5,\\"n\\":0}\\n"',
      '"{\\"type\\":\\"\u2028\\"}\\n"',
    ]);
  });
});

describe("client messages compared with the stored ones", () => {
  const user = (content: unknown): Dict => ({ role: "user", content });
  const stopped = (content: unknown, extra: Dict = {}): Dict => ({ role: "assistant", content, ...extra });
  const PAIRS: [string, unknown, unknown][] = [
    ["same text", "q", "q"],
    ["1 and true", 1, true],
    ["0 and false", 0, false],
    ["1 and 1.0", 1, 1.0],
    ["0 and -0", 0, -0],
    ["keys in another order", [{ type: "text", text: "q", x: 1 }], [{ x: 1, text: "q", type: "text" }]],
    ["list and same list", ["a", 1], ["a", 1]],
    ["null and absent", null, undefined],
    ["text and list", "q", ["q"]],
  ];

  it("a stopped turn's tool state grafted back, by position and by equal question and answer", () => {
    // F3.3: isDeepStrictEqual: true is not 1.
    const rows = PAIRS.map(([l, client, stored]) => {
      const filters = [user(client), stopped("partial")];
      const storable = [user(client), stopped("partial")];
      const db = [
        stored === undefined ? { role: "user" } : user(stored),
        stopped("partial", { isTruncated: true, tool_history: [{ role: "tool" }] }),
      ];
      return `${l} -> ${outcome(() => graftStoppedTurnState(filters, storable, db))}`;
    });
    expect(rows).toStrictEqual([
      "same text -> 1",
      "1 and true -> 0",
      "0 and false -> 0",
      "1 and 1.0 -> 1",
      "0 and -0 -> 0",
      "keys in another order -> 1",
      "list and same list -> 1",
      "null and absent -> 1",
      "text and list -> 0",
    ]);
  });

  it("a handover rebaseline accepted, and the lists of a continued message merged", () => {
    // F3.3: isDeepStrictEqual: true is not 1, -0 is not 0.
    const rows = PAIRS.flatMap(([l, client, stored]) => {
      const merged: Dict = { task_runs: [client, "new"] };
      mergePrevSegmentLists({ task_runs: [stored ?? null] }, merged);
      return [
        `${l} handover -> ${outcome(() => handoverRebaselineOk([user(stored)], [user(client)]))}`,
        `${l} merged lists -> ${dump(merged["task_runs"])}`,
      ];
    });
    expect(rows).toStrictEqual([
      "same text handover -> true",
      'same text merged lists -> ["q","new"]',
      "1 and true handover -> false",
      '1 and true merged lists -> [true,1,"new"]',
      "0 and false handover -> false",
      '0 and false merged lists -> [false,0,"new"]',
      "1 and 1.0 handover -> true",
      '1 and 1.0 merged lists -> [1,"new"]',
      "0 and -0 handover -> false",
      '0 and -0 merged lists -> [0,0,"new"]',
      "keys in another order handover -> true",
      'keys in another order merged lists -> [[{"x":1,"text":"q","type":"text"}],"new"]',
      "list and same list handover -> true",
      'list and same list merged lists -> [["a",1],"new"]',
      "null and absent handover -> false",
      'null and absent merged lists -> [null,"new"]',
      "text and list handover -> false",
      'text and list merged lists -> [["q"],"q","new"]',
    ]);
  });
});

describe("other turn readers", () => {
  it("the resume instruction after a reply that is only reasoning, think tags in any case", () => {
    // F3.3: a think tag spelled with İ or ı is no tag.
    const texts = [
      "<think>r</think>",
      "<THINK>r</THINK>\n",
      "<thİnk>r</thİnk>",
      "<thınk>r</thınk>",
      "a <think>r</think>",
    ];
    expect(texts.map((x) => `${dump(x)} -> ${dump(resumeInstruction(x).slice(0, 40))}`)).toStrictEqual([
      '"<think>r</think>" -> "Your thinking phase is over. Now write y"',
      '"<THINK>r</THINK>\\n" -> "Your thinking phase is over. Now write y"',
      '"<thİnk>r</thİnk>" -> "Resume your previous answer exactly wher"',
      '"<thınk>r</thınk>" -> "Resume your previous answer exactly wher"',
      '"a <think>r</think>" -> "Resume your previous answer exactly wher"',
    ]);
  });

  it("durations of a continued message added and rounded", () => {
    // F3.3: toFixed rounds an exact half up.
    const pairs: [number, number][] = [
      [0.0625, 0.0625],
      [0.1875, 0.1875],
      [1.5, 1.125],
      [2.6, 0.075],
      [1, 0.005],
    ];
    expect(
      pairs.map(
        ([a, b]) =>
          `${a}+${b} -> ${dump(mergeContinueMetrics({ duration: a }, { duration: b })["duration"])}`,
      ),
    ).toStrictEqual([
      "0.0625+0.0625 -> 0.13",
      "0.1875+0.1875 -> 0.38",
      "1.5+1.125 -> 2.63",
      "2.6+0.075 -> 2.68",
      "1+0.005 -> 1",
    ]);
  });

  it("attached file blocks removed for the title, white space of each kind around their markers", () => {
    // F3.3: white space is \p{White_Space}: FS, GS, RS and US are not white space.
    const spaces = [
      " ",
      "\t",
      "\u000b",
      "\u001c",
      "\u001f",
      "\u0085",
      "\u00a0",
      "\u2028",
      "\u3000",
      "\ufeff",
      "\u200b",
    ];
    const rows = spaces.map(
      (s) =>
        `${dump(s)} -> ${dump(retirerFichiersJoints(`a ---${s}FILE: n.txt${s}---\nbody\n---${s}END FILE${s}---${s}b`))}`,
    );
    expect(rows).toStrictEqual([
      '" " -> "a b"',
      '"\\t" -> "a b"',
      '"\\u000b" -> "a b"',
      '"\\u001c" -> "a ---\\u001cFILE: n.txt\\u001c---\\nbody\\n---\\u001cEND FILE\\u001c---\\u001cb"',
      '"\\u001f" -> "a ---\\u001fFILE: n.txt\\u001f---\\nbody\\n---\\u001fEND FILE\\u001f---\\u001fb"',
      '"\u0085" -> "a b"',
      '"\u00a0" -> "a b"',
      '"\u2028" -> "a b"',
      '"\u3000" -> "a b"',
      '"\ufeff" -> "a ---\ufeffFILE: n.txt\ufeff---\\nbody\\n---\ufeffEND FILE\ufeff---\ufeffb"',
      '"\u200b" -> "a ---\u200bFILE: n.txt\u200b---\\nbody\\n---\u200bEND FILE\u200b---\u200bb"',
    ]);
  });
});
