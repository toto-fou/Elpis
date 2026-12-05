// SPDX-License-Identifier: MIT
/** apps/core/test/chat/native-forms-characterization.test.ts — how the chat store and the prompt templates read values of unknown shape: the todo list written to a chat, a new title, a usage report, the text of a refused save and the fields of a template, form by form. */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { normaliser } from "../../src/chat/gabarits";
import {
  ChatIdCollisionError,
  cleanCtxUsage,
  getChatTodos,
  renameChat,
  setChatTodos,
  upsertChat,
} from "../../src/chat/stockage";

const dump = (v: unknown): string => JSON.stringify(v) ?? "undefined";
const failure = (e: unknown): string =>
  e instanceof Error ? `${e.name}: ${e.message}` : `throws ${String(e)}`;
const outcome = (f: () => unknown): string => {
  try {
    return dump(f());
  } catch (e) {
    return failure(e);
  }
};
/** JSON values a stored field or a body field can hold, labelled; `absent` leaves the key out. */
const FORMS: [string, unknown][] = [
  ["absent", undefined],
  ["null", null],
  ["true", true],
  ["false", false],
  ["0", 0],
  ["7", 7],
  ["1.5", 1.5],
  ['"7"', "7"],
  ['""', ""],
  ['" "', " "],
  ['"x"', "x"],
  ["[]", []],
  ['["a"]', ["a"]],
  ["{}", {}],
  ['{"k":1}', { k: 1 }],
];
const withKey = (base: Record<string, unknown>, key: string, v: unknown): Record<string, unknown> =>
  v === undefined ? base : { ...base, [key]: v };

describe("chat store writers", () => {
  let t: BaseDeTest;
  let n = 0;
  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice','s','h',0,0)",
    );
  });
  afterAll(async () => {
    await t.fermer();
  });
  const chat = async (): Promise<string> => {
    const id = `c${(n += 1)}`;
    await upsertChat(t.base, 1, id, "T", [], 1_700_000_000);
    return id;
  };
  const written = async (todos: unknown): Promise<string> => {
    const id = await chat();
    try {
      return `${dump(await setChatTodos(t.base, 1, id, todos))} ${dump(await getChatTodos(t.base, 1, id))}`;
    } catch (e) {
      return failure(e);
    }
  };

  it("the todo list in each form, then content, status and priority of an item in each form", async () => {
    const rows: string[] = [];
    for (const [l, v] of FORMS) rows.push(`todos=${l} -> ${await written(v)}`);
    for (const k of ["content", "status", "priority"])
      for (const [l, v] of FORMS)
        rows.push(
          `${k}=${l} -> ${await written([withKey({ content: "c", status: "done", priority: "high" }, k, v)])}`,
        );
    rows.push(
      `long -> ${await written([{ content: "c".repeat(400), status: "s".repeat(20), priority: "p".repeat(10) }])}`,
    );
    const many = await chat();
    await setChatTodos(
      t.base,
      1,
      many,
      Array.from({ length: 51 }, (_, i) => ({ content: `t${i}` })),
    );
    rows.push(`51 items -> ${(await getChatTodos(t.base, 1, many)).length} kept`);
    expect(rows).toStrictEqual([
      "todos=absent -> true []",
      "todos=null -> true []",
      "todos=true -> Error: the todo list is not a list",
      "todos=false -> true []",
      "todos=0 -> true []",
      "todos=7 -> Error: the todo list is not a list",
      "todos=1.5 -> Error: the todo list is not a list",
      'todos="7" -> true []',
      'todos="" -> true []',
      'todos=" " -> true []',
      'todos="x" -> true []',
      "todos=[] -> true []",
      'todos=["a"] -> true []',
      "todos={} -> true []",
      'todos={"k":1} -> KeyError: slice(None, 50, None)',
      'content=absent -> true [{"content":"c","status":"done","priority":"high"}]',
      "content=null -> true []",
      'content=true -> true [{"content":"True","status":"done","priority":"high"}]',
      "content=false -> true []",
      "content=0 -> true []",
      'content=7 -> true [{"content":"7","status":"done","priority":"high"}]',
      'content=1.5 -> true [{"content":"1.5","status":"done","priority":"high"}]',
      'content="7" -> true [{"content":"7","status":"done","priority":"high"}]',
      'content="" -> true []',
      'content=" " -> true []',
      'content="x" -> true [{"content":"x","status":"done","priority":"high"}]',
      "content=[] -> true []",
      'content=["a"] -> true [{"content":"[\'a\']","status":"done","priority":"high"}]',
      "content={} -> true []",
      'content={"k":1} -> true [{"content":"{\'k\': 1}","status":"done","priority":"high"}]',
      'status=absent -> true [{"content":"c","status":"done","priority":"high"}]',
      'status=null -> true [{"content":"c","status":"pending","priority":"high"}]',
      'status=true -> true [{"content":"c","status":"True","priority":"high"}]',
      'status=false -> true [{"content":"c","status":"pending","priority":"high"}]',
      'status=0 -> true [{"content":"c","status":"pending","priority":"high"}]',
      'status=7 -> true [{"content":"c","status":"7","priority":"high"}]',
      'status=1.5 -> true [{"content":"c","status":"1.5","priority":"high"}]',
      'status="7" -> true [{"content":"c","status":"7","priority":"high"}]',
      'status="" -> true [{"content":"c","status":"pending","priority":"high"}]',
      'status=" " -> true [{"content":"c","status":" ","priority":"high"}]',
      'status="x" -> true [{"content":"c","status":"x","priority":"high"}]',
      'status=[] -> true [{"content":"c","status":"pending","priority":"high"}]',
      'status=["a"] -> true [{"content":"c","status":"[\'a\']","priority":"high"}]',
      'status={} -> true [{"content":"c","status":"pending","priority":"high"}]',
      'status={"k":1} -> true [{"content":"c","status":"{\'k\': 1}","priority":"high"}]',
      'priority=absent -> true [{"content":"c","status":"done","priority":"high"}]',
      'priority=null -> true [{"content":"c","status":"done","priority":"medium"}]',
      'priority=true -> true [{"content":"c","status":"done","priority":"True"}]',
      'priority=false -> true [{"content":"c","status":"done","priority":"medium"}]',
      'priority=0 -> true [{"content":"c","status":"done","priority":"medium"}]',
      'priority=7 -> true [{"content":"c","status":"done","priority":"7"}]',
      'priority=1.5 -> true [{"content":"c","status":"done","priority":"1.5"}]',
      'priority="7" -> true [{"content":"c","status":"done","priority":"7"}]',
      'priority="" -> true [{"content":"c","status":"done","priority":"medium"}]',
      'priority=" " -> true [{"content":"c","status":"done","priority":" "}]',
      'priority="x" -> true [{"content":"c","status":"done","priority":"x"}]',
      'priority=[] -> true [{"content":"c","status":"done","priority":"medium"}]',
      'priority=["a"] -> true [{"content":"c","status":"done","priority":"[\'a\']"}]',
      'priority={} -> true [{"content":"c","status":"done","priority":"medium"}]',
      'priority={"k":1} -> true [{"content":"c","status":"done","priority":"{\'k\': 1}"}]',
      'long -> true [{"content":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","status":"ssssssssssssssss","priority":"pppppppp"}]',
      "51 items -> 50 kept",
    ]);
  });

  it("a new title in each form", async () => {
    const rows: string[] = [];
    const forms: [string, unknown][] = [
      ...FORMS,
      ['"  T\\u00e9  "', "  T\u00e9  "],
      ["65 chars", "t".repeat(65)],
    ];
    for (const [l, v] of forms) {
      const id = await chat();
      try {
        const ok = await renameChat(t.base, 1, id, v);
        const row = await t.base.get<{ title: string }>("SELECT title FROM chats WHERE id=?", [id]);
        rows.push(`${l} -> ${dump(ok)} ${dump(row?.title)}`);
      } catch (e) {
        rows.push(`${l} -> ${failure(e)}`);
      }
    }
    expect(rows).toStrictEqual([
      'absent -> false "T"',
      'null -> false "T"',
      "true -> AttributeError: 'bool' object has no attribute 'strip'",
      'false -> false "T"',
      '0 -> false "T"',
      "7 -> AttributeError: 'int' object has no attribute 'strip'",
      "1.5 -> AttributeError: 'float' object has no attribute 'strip'",
      '"7" -> true "7"',
      '"" -> false "T"',
      '" " -> false "T"',
      '"x" -> true "x"',
      '[] -> false "T"',
      "[\"a\"] -> AttributeError: 'list' object has no attribute 'strip'",
      '{} -> false "T"',
      "{\"k\":1} -> AttributeError: 'dict' object has no attribute 'strip'",
      '"  T\\u00e9  " -> true "Té"',
      '65 chars -> true "tttttttttttttttttttttttttttttttttttttttttttttttttttttttttttt"',
    ]);
  });
});

describe("chat store readers and texts", () => {
  it("the text of a refused save names the chat id", () => {
    const ids = ["abc", "it's", 'say "x"', "é", "a\\b", "tab\tx"];
    expect(ids.map((i) => new ChatIdCollisionError(i).message)).toStrictEqual([
      "chat_id collision: chat 'abc' exists for a different user",
      'chat_id collision: chat "it\'s" exists for a different user',
      "chat_id collision: chat 'say \"x\"' exists for a different user",
      "chat_id collision: chat 'é' exists for a different user",
      "chat_id collision: chat 'a\\\\b' exists for a different user",
      "chat_id collision: chat 'tab\\tx' exists for a different user",
    ]);
  });

  it("the percentage of a usage report on exact halves", () => {
    const reports: [number, number][] = [
      [1, 8],
      [3, 8],
      [5, 8],
      [1, 200],
      [3, 200],
      [5, 200],
      [7, 16],
      [1, 3],
    ];
    expect(
      reports.map(
        ([u, tot]) =>
          `${u}/${tot} -> ${outcome(() => cleanCtxUsage({ used: u, total: tot, ts: 1 })?.["pct"])}`,
      ),
    ).toStrictEqual([
      "1/8 -> 12",
      "3/8 -> 38",
      "5/8 -> 62",
      "1/200 -> 0",
      "3/200 -> 2",
      "5/200 -> 2",
      "7/16 -> 44",
      "1/3 -> 33",
    ]);
  });
});

describe("the fields of a prompt template", () => {
  it("name, content and title in each form", () => {
    const base = { name: "greet", content: "Hello", title: "Greeting" };
    const rows = ["name", "content", "title"].flatMap((k) =>
      FORMS.map(([l, v]) => {
        const data = withKey({ ...base }, k, v);
        if (v === undefined) delete data[k];
        return `${k}=${l} -> ${outcome(() => normaliser(data))}`;
      }),
    );
    rows.push(`not an object -> ${outcome(() => normaliser("x"))}`);
    rows.push(
      `title spaces -> ${outcome(() => normaliser({ ...base, title: " a \u0085 b\u001cc\u00a0d " }))}`,
    );
    expect(rows).toStrictEqual([
      "name=absent -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.",
      "name=null -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.",
      'name=true -> {"name":"true","title":"Greeting","content":"Hello"}',
      "name=false -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.",
      "name=0 -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.",
      'name=7 -> {"name":"7","title":"Greeting","content":"Hello"}',
      "name=1.5 -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.",
      'name="7" -> {"name":"7","title":"Greeting","content":"Hello"}',
      'name="" -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.',
      'name=" " -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.',
      'name="x" -> {"name":"x","title":"Greeting","content":"Hello"}',
      "name=[] -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.",
      'name=["a"] -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.',
      "name={} -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.",
      'name={"k":1} -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.',
      "content=absent -> TemplateError: Contenu requis.",
      "content=null -> TemplateError: Contenu requis.",
      'content=true -> {"name":"greet","title":"Greeting","content":"True"}',
      "content=false -> TemplateError: Contenu requis.",
      "content=0 -> TemplateError: Contenu requis.",
      'content=7 -> {"name":"greet","title":"Greeting","content":"7"}',
      'content=1.5 -> {"name":"greet","title":"Greeting","content":"1.5"}',
      'content="7" -> {"name":"greet","title":"Greeting","content":"7"}',
      'content="" -> TemplateError: Contenu requis.',
      'content=" " -> TemplateError: Contenu requis.',
      'content="x" -> {"name":"greet","title":"Greeting","content":"x"}',
      "content=[] -> TemplateError: Contenu requis.",
      'content=["a"] -> {"name":"greet","title":"Greeting","content":"[\'a\']"}',
      "content={} -> TemplateError: Contenu requis.",
      'content={"k":1} -> {"name":"greet","title":"Greeting","content":"{\'k\': 1}"}',
      'title=absent -> {"name":"greet","title":"greet","content":"Hello"}',
      'title=null -> {"name":"greet","title":"greet","content":"Hello"}',
      'title=true -> {"name":"greet","title":"True","content":"Hello"}',
      'title=false -> {"name":"greet","title":"greet","content":"Hello"}',
      'title=0 -> {"name":"greet","title":"greet","content":"Hello"}',
      'title=7 -> {"name":"greet","title":"7","content":"Hello"}',
      'title=1.5 -> {"name":"greet","title":"1.5","content":"Hello"}',
      'title="7" -> {"name":"greet","title":"7","content":"Hello"}',
      'title="" -> {"name":"greet","title":"greet","content":"Hello"}',
      'title=" " -> {"name":"greet","title":"greet","content":"Hello"}',
      'title="x" -> {"name":"greet","title":"x","content":"Hello"}',
      'title=[] -> {"name":"greet","title":"greet","content":"Hello"}',
      'title=["a"] -> {"name":"greet","title":"[\'a\']","content":"Hello"}',
      'title={} -> {"name":"greet","title":"greet","content":"Hello"}',
      'title={"k":1} -> {"name":"greet","title":"{\'k\': 1}","content":"Hello"}',
      "not an object -> TemplateError: Raccourci invalide : lettres minuscules, chiffres, - et _ (40 caractères au plus), sans espace.",
      'title spaces -> {"name":"greet","title":"a \u0085 b\\u001cc d","content":"Hello"}',
    ]);
  });
});
