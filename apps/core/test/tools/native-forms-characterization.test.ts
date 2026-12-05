// SPDX-License-Identifier: MIT
/** apps/core/test/tools/native-forms-characterization.test.ts — how the tools read values of unknown shape: the previous todo list of a chat and the notes the model reads, the stored checklist, the `agents` section of config.json and the custom agents of an account, form by form. */
import "../moteur-environnement";

import { parseConfigFile } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { counts, currentTask, renderChecklist } from "../../src/tools/builtin/format-todo";
import { agentsRoster, validateCustomAgents } from "../../src/tools/builtin/task";
import { reglagesAgentsDepuis } from "../../src/tools/builtin/task/reglages";
import { installerManifesteMcp } from "../../src/tools/ports";
import { normalize, normText, normStatus } from "../../src/tools/todo/normalisation";

/** The agents settings read from a config.json holding `agents`, through its schema. */
const agentsSection = (agents: unknown) => reglagesAgentsDepuis(parseConfigFile({ agents }).file.agents);

const dump = (v: unknown): string => JSON.stringify(v) ?? "undefined";
const outcome = (f: () => unknown): string => {
  try {
    return dump(f());
  } catch (e) {
    return e instanceof Error ? `${e.name}: ${e.message}` : `throws ${String(e)}`;
  }
};
/** JSON values a stored row or a config key can hold, labelled; `absent` leaves the key out. */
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
  ['"x"', "x"],
  ["[]", []],
  ['["a"]', ["a"]],
  ["{}", {}],
  ['{"k":1}', { k: 1 }],
];
const withKey = (base: Record<string, unknown>, key: string, v: unknown): Record<string, unknown> =>
  v === undefined ? base : { ...base, [key]: v };

describe("the todo list: previous items of the chat and the notes the model reads", () => {
  it("content, status and priority of a previous item in each form", () => {
    const item = { content: "write tests", status: null };
    const text: [string, unknown][] = [
      ['"write tests"', "write tests"],
      ['" Write Tests. "', " Write Tests. "],
      ['"done"', "done"],
      ['"In Progress"', "In Progress"],
      ['"HIGH"', "HIGH"],
      ['" low "', " low "],
    ];
    const ALL = [...FORMS, ...text];
    const rows = [
      ...ALL.map(
        ([l, v]) =>
          `prev content=${l} -> ${outcome(() => normalize([item], [withKey({ status: "completed", priority: "high" }, "content", v)]))}`,
      ),
      ...ALL.map(
        ([l, v]) =>
          `prev status=${l} -> ${outcome(() => normalize([item], [withKey({ content: "write tests", priority: "low" }, "status", v)]))}`,
      ),
      ...ALL.map(
        ([l, v]) =>
          `prev priority=${l} -> ${outcome(() => normalize([{ content: "write tests", status: "pending" }], [withKey({ content: "write tests", status: "pending" }, "priority", v)]))}`,
      ),
      `prev not a list item -> ${outcome(() => normalize([item], ["write tests", 5, null]))}`,
    ];
    expect(rows).toStrictEqual([
      'prev content=absent -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content=null -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content=true -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content=false -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content=0 -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content=7 -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content=1.5 -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content="7" -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content="" -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content="x" -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content=[] -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content=["a"] -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content={} -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content={"k":1} -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content="write tests" -> [[{"content":"write tests","status":"completed","priority":"high"}],["Item 1: no status — kept [completed]. Always send the status of every item."]]',
      'prev content=" Write Tests. " -> [[{"content":"write tests","status":"completed","priority":"high"}],["Item 1: no status — kept [completed]. Always send the status of every item."]]',
      'prev content="done" -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content="In Progress" -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content="HIGH" -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev content=" low " -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=absent -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=null -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=true -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=false -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=0 -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=7 -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=1.5 -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status="7" -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status="" -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status="x" -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=[] -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=["a"] -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status={} -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status={"k":1} -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status="write tests" -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=" Write Tests. " -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status="done" -> [[{"content":"write tests","status":"completed","priority":"low"}],["Item 1: no status — kept [completed]. Always send the status of every item."]]',
      'prev status="In Progress" -> [[{"content":"write tests","status":"in_progress","priority":"low"}],["Item 1: no status — kept [in_progress]. Always send the status of every item."]]',
      'prev status="HIGH" -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev status=" low " -> [[{"content":"write tests","status":"pending","priority":"low"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
      'prev priority=absent -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority=null -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority=true -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority=false -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority=0 -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority=7 -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority=1.5 -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority="7" -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority="" -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority="x" -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority=[] -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority=["a"] -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority={} -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority={"k":1} -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority="write tests" -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority=" Write Tests. " -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority="done" -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority="In Progress" -> [[{"content":"write tests","status":"pending","priority":"medium"}],[]]',
      'prev priority="HIGH" -> [[{"content":"write tests","status":"pending","priority":"high"}],[]]',
      'prev priority=" low " -> [[{"content":"write tests","status":"pending","priority":"low"}],[]]',
      'prev not a list item -> [[{"content":"write tests","status":"pending","priority":"medium"}],["Item 1: no status — kept [pending]. Always send the status of every item."]]',
    ]);
  });

  it("the note on an unknown status quotes it", () => {
    // F3.3: the status is quoted as written, between single quotes.
    const statuses = [
      "zzz",
      "it's",
      'say "x"',
      "both'\"",
      "a\\b",
      "x\ny",
      "é",
      "\u200b",
      " DONE ",
      "in-progress",
    ];
    const rows = statuses.map(
      (s) => `${dump(s)} -> ${outcome(() => normalize([{ content: "c", status: s }], null))}`,
    );
    expect(rows).toStrictEqual([
      '"zzz" -> [[{"content":"c","status":"pending","priority":"medium"}],["Item 1: unknown status \'zzz\' — kept [pending]. Always send the status of every item."]]',
      '"it\'s" -> [[{"content":"c","status":"pending","priority":"medium"}],["Item 1: unknown status \'it\'s\' — kept [pending]. Always send the status of every item."]]',
      '"say \\"x\\"" -> [[{"content":"c","status":"pending","priority":"medium"}],["Item 1: unknown status \'say \\"x\\"\' — kept [pending]. Always send the status of every item."]]',
      '"both\'\\"" -> [[{"content":"c","status":"pending","priority":"medium"}],["Item 1: unknown status \'both\'\\"\' — kept [pending]. Always send the status of every item."]]',
      '"a\\\\b" -> [[{"content":"c","status":"pending","priority":"medium"}],["Item 1: unknown status \'a\\\\b\' — kept [pending]. Always send the status of every item."]]',
      '"x\\ny" -> [[{"content":"c","status":"pending","priority":"medium"}],["Item 1: unknown status \'x\\ny\' — kept [pending]. Always send the status of every item."]]',
      '"é" -> [[{"content":"c","status":"pending","priority":"medium"}],["Item 1: unknown status \'é\' — kept [pending]. Always send the status of every item."]]',
      '"\u200b" -> [[{"content":"c","status":"pending","priority":"medium"}],["Item 1: unknown status \'\u200b\' — kept [pending]. Always send the status of every item."]]',
      '" DONE " -> [[{"content":"c","status":"completed","priority":"medium"}],[]]',
      '"in-progress" -> [[{"content":"c","status":"in_progress","priority":"medium"}],[]]',
    ]);
  });

  it("labels compared after normalisation; statuses and their synonyms", () => {
    const labels = [
      "Straße",
      "STRASSE",
      "ﬁle",
      "FILE",
      "e\u0301",
      "é",
      "İ",
      "  A  b. ",
      "A\u001cB",
      "A\u00a0B",
    ];
    const statuses = ["done", " DONE ", "In Progress", "in-progress", "not started", "Cancelled", "x"];
    expect([
      ...labels.map((s) => `label ${dump(s)} -> ${dump(normText(s))}`),
      ...statuses.map((s) => `status ${dump(s)} -> ${dump(normStatus(s))}`),
    ]).toStrictEqual([
      'label "Straße" -> "strasse"',
      'label "STRASSE" -> "strasse"',
      'label "ﬁle" -> "file"',
      'label "FILE" -> "file"',
      'label "e\u0301" -> "é"',
      'label "é" -> "é"',
      'label "İ" -> "i\u0307"',
      'label "  A  b. " -> "a b"',
      // U+001C..U+001F are separators, not white space: the label keeps them.
      'label "A\\u001cB" -> "a\\u001cb"',
      'label "A\u00a0B" -> "a b"',
      'status "done" -> "completed"',
      'status " DONE " -> "completed"',
      'status "In Progress" -> "in_progress"',
      'status "in-progress" -> "in_progress"',
      'status "not started" -> "pending"',
      'status "Cancelled" -> "cancelled"',
      'status "x" -> null',
    ]);
  });
});

describe("the stored checklist shown to the model", () => {
  it("status and content of a stored item in each form", () => {
    // F3.3: a field that is not text reads as empty (its status as pending).
    const rows = [
      ...FORMS.map(([l, v]) => {
        const todos = [withKey({ content: "c" }, "status", v)];
        return `status=${l} -> ${dump(renderChecklist(todos))} ${dump(counts(todos))}`;
      }),
      ...FORMS.map(([l, v]) => {
        const todos = [withKey({ status: "in_progress" }, "content", v)];
        return `content=${l} -> ${dump(renderChecklist(todos))} current=${dump(currentTask(todos))}`;
      }),
    ];
    expect(rows).toStrictEqual([
      'status=absent -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status=null -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status=true -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status=false -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status=0 -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status=7 -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status=1.5 -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status="7" -> "1. [7] c" {"total":1,"done":0,"open":0}',
      'status="" -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status="x" -> "1. [x] c" {"total":1,"done":0,"open":0}',
      'status=[] -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status=["a"] -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status={} -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'status={"k":1} -> "1. [pending] c" {"total":1,"done":0,"open":0}',
      'content=absent -> "1. [in_progress] " current=""',
      'content=null -> "1. [in_progress] " current=""',
      'content=true -> "1. [in_progress] " current=""',
      'content=false -> "1. [in_progress] " current=""',
      'content=0 -> "1. [in_progress] " current=""',
      'content=7 -> "1. [in_progress] " current=""',
      'content=1.5 -> "1. [in_progress] " current=""',
      'content="7" -> "1. [in_progress] 7" current="7"',
      'content="" -> "1. [in_progress] " current=""',
      'content="x" -> "1. [in_progress] x" current="x"',
      'content=[] -> "1. [in_progress] " current=""',
      'content=["a"] -> "1. [in_progress] " current=""',
      'content={} -> "1. [in_progress] " current=""',
      'content={"k":1} -> "1. [in_progress] " current=""',
    ]);
  });
});

describe("the agents section of config.json", () => {
  const integerForms = (b: number): [string, unknown][] => [
    ...FORMS.filter(([l]) => ["absent", "null", "true", "false", "0", '""', '"x"', "[]", "{}"].includes(l)),
    [String(b), b],
    [`${b}.5`, b + 0.5],
    [`"${b}"`, String(b)],
    [`" ${b} "`, ` ${b} `],
    [`"+${b}"`, `+${b}`],
    [`"${b}.0"`, `${b}.0`],
    ["Arabic-Indic digits", String(b).replace(/[0-9]/gu, (d) => String.fromCodePoint(0x660 + Number(d)))],
    ["1e20", 1e20],
    ["-3", -3],
  ];
  const key = ([head, ...rest]: string[], v: unknown): Record<string, unknown> =>
    head === undefined ? {} : rest.length === 0 ? withKey({}, head, v) : { [head]: key(rest, v) };
  const read = (path: string[], v: unknown): unknown => {
    let node: unknown = agentsSection(key(path, v));
    for (const p of path)
      node =
        typeof node === "object" && node !== null
          ? Object.getOwnPropertyDescriptor(node, p)?.value
          : undefined;
    return node;
  };

  it("integer keys in each form", () => {
    // F3.3: read by the config.json schema: safe integers or ASCII digit text, a fraction as its integer part; booleans, `_` and other digits take the default, traced.
    const keys: [string, number][] = [
      ["max_tasks_per_turn", 5],
      ["thinking_budget_tokens", 1024],
      ["max_child_tokens_per_turn", 20000],
      ["background_timeout_s", 600],
    ];
    const rows = keys.flatMap(([k, b]) =>
      integerForms(b).map(([l, v]) => `${k}=${l} -> ${outcome(() => read([k], v))}`),
    );
    expect(rows).toStrictEqual([
      "max_tasks_per_turn=absent -> 12",
      "max_tasks_per_turn=null -> 12",
      "max_tasks_per_turn=true -> 12",
      "max_tasks_per_turn=false -> 12",
      "max_tasks_per_turn=0 -> 12",
      'max_tasks_per_turn="" -> 12',
      'max_tasks_per_turn="x" -> 12',
      "max_tasks_per_turn=[] -> 12",
      "max_tasks_per_turn={} -> 12",
      "max_tasks_per_turn=5 -> 5",
      "max_tasks_per_turn=5.5 -> 5",
      'max_tasks_per_turn="5" -> 5',
      'max_tasks_per_turn=" 5 " -> 5',
      'max_tasks_per_turn="+5" -> 5',
      'max_tasks_per_turn="5.0" -> 12',
      "max_tasks_per_turn=Arabic-Indic digits -> 12",
      "max_tasks_per_turn=1e20 -> 12",
      "max_tasks_per_turn=-3 -> 12",
      "thinking_budget_tokens=absent -> 8192",
      "thinking_budget_tokens=null -> 8192",
      "thinking_budget_tokens=true -> 8192",
      "thinking_budget_tokens=false -> 8192",
      "thinking_budget_tokens=0 -> 8192",
      'thinking_budget_tokens="" -> 8192',
      'thinking_budget_tokens="x" -> 8192',
      "thinking_budget_tokens=[] -> 8192",
      "thinking_budget_tokens={} -> 8192",
      "thinking_budget_tokens=1024 -> 1024",
      "thinking_budget_tokens=1024.5 -> 1024",
      'thinking_budget_tokens="1024" -> 1024',
      'thinking_budget_tokens=" 1024 " -> 1024',
      'thinking_budget_tokens="+1024" -> 1024',
      'thinking_budget_tokens="1024.0" -> 8192',
      "thinking_budget_tokens=Arabic-Indic digits -> 8192",
      "thinking_budget_tokens=1e20 -> 8192",
      "thinking_budget_tokens=-3 -> 8192",
      "max_child_tokens_per_turn=absent -> 0",
      "max_child_tokens_per_turn=null -> 0",
      "max_child_tokens_per_turn=true -> 0",
      "max_child_tokens_per_turn=false -> 0",
      "max_child_tokens_per_turn=0 -> 0",
      'max_child_tokens_per_turn="" -> 0',
      'max_child_tokens_per_turn="x" -> 0',
      "max_child_tokens_per_turn=[] -> 0",
      "max_child_tokens_per_turn={} -> 0",
      "max_child_tokens_per_turn=20000 -> 20000",
      "max_child_tokens_per_turn=20000.5 -> 20000",
      'max_child_tokens_per_turn="20000" -> 20000',
      'max_child_tokens_per_turn=" 20000 " -> 20000',
      'max_child_tokens_per_turn="+20000" -> 20000',
      'max_child_tokens_per_turn="20000.0" -> 0',
      "max_child_tokens_per_turn=Arabic-Indic digits -> 0",
      "max_child_tokens_per_turn=1e20 -> 0",
      "max_child_tokens_per_turn=-3 -> 0",
      "background_timeout_s=absent -> 3600",
      "background_timeout_s=null -> 3600",
      "background_timeout_s=true -> 3600",
      "background_timeout_s=false -> 3600",
      "background_timeout_s=0 -> 3600",
      'background_timeout_s="" -> 3600',
      'background_timeout_s="x" -> 3600',
      "background_timeout_s=[] -> 3600",
      "background_timeout_s={} -> 3600",
      "background_timeout_s=600 -> 600",
      "background_timeout_s=600.5 -> 600",
      'background_timeout_s="600" -> 600',
      'background_timeout_s=" 600 " -> 600',
      'background_timeout_s="+600" -> 600',
      'background_timeout_s="600.0" -> 3600',
      "background_timeout_s=Arabic-Indic digits -> 3600",
      "background_timeout_s=1e20 -> 3600",
      "background_timeout_s=-3 -> 3600",
    ]);
  });

  it("switches and modes in each form", () => {
    const extra: [string, unknown][] = [
      ['"true"', "true"],
      ['"false"', "false"],
      ['"on"', "on"],
      ['"ON"', "ON"],
      ['" on "', " on "],
      ['"inherit"', "inherit"],
      ["1", 1],
    ];
    const paths = [
      ["user_browser_session_allowed"],
      ["read_only", "defaults", "explore"],
      ["read_only", "forced", "implement"],
      ["thinking", "defaults", "implement"],
    ];
    const rows = paths.flatMap((p) =>
      [...FORMS, ...extra].map(([l, v]) => `${p.join(".")}=${l} -> ${outcome(() => read(p, v))}`),
    );
    expect(rows).toStrictEqual([
      "user_browser_session_allowed=absent -> true",
      "user_browser_session_allowed=null -> true",
      "user_browser_session_allowed=true -> true",
      "user_browser_session_allowed=false -> false",
      "user_browser_session_allowed=0 -> false",
      "user_browser_session_allowed=7 -> false",
      "user_browser_session_allowed=1.5 -> false",
      'user_browser_session_allowed="7" -> false',
      'user_browser_session_allowed="" -> false',
      'user_browser_session_allowed="x" -> false',
      "user_browser_session_allowed=[] -> false",
      'user_browser_session_allowed=["a"] -> false',
      "user_browser_session_allowed={} -> false",
      'user_browser_session_allowed={"k":1} -> false',
      'user_browser_session_allowed="true" -> false',
      'user_browser_session_allowed="false" -> false',
      'user_browser_session_allowed="on" -> false',
      'user_browser_session_allowed="ON" -> false',
      'user_browser_session_allowed=" on " -> false',
      'user_browser_session_allowed="inherit" -> false',
      "user_browser_session_allowed=1 -> false",
      "read_only.defaults.explore=absent -> true",
      "read_only.defaults.explore=null -> true",
      "read_only.defaults.explore=true -> true",
      "read_only.defaults.explore=false -> false",
      "read_only.defaults.explore=0 -> true",
      "read_only.defaults.explore=7 -> true",
      "read_only.defaults.explore=1.5 -> true",
      'read_only.defaults.explore="7" -> true',
      'read_only.defaults.explore="" -> true',
      'read_only.defaults.explore="x" -> true',
      "read_only.defaults.explore=[] -> true",
      'read_only.defaults.explore=["a"] -> true',
      "read_only.defaults.explore={} -> true",
      'read_only.defaults.explore={"k":1} -> true',
      'read_only.defaults.explore="true" -> true',
      'read_only.defaults.explore="false" -> true',
      'read_only.defaults.explore="on" -> true',
      'read_only.defaults.explore="ON" -> true',
      'read_only.defaults.explore=" on " -> true',
      'read_only.defaults.explore="inherit" -> true',
      "read_only.defaults.explore=1 -> true",
      "read_only.forced.implement=absent -> false",
      "read_only.forced.implement=null -> false",
      "read_only.forced.implement=true -> true",
      "read_only.forced.implement=false -> false",
      "read_only.forced.implement=0 -> false",
      "read_only.forced.implement=7 -> false",
      "read_only.forced.implement=1.5 -> false",
      'read_only.forced.implement="7" -> false',
      'read_only.forced.implement="" -> false',
      'read_only.forced.implement="x" -> false',
      "read_only.forced.implement=[] -> false",
      'read_only.forced.implement=["a"] -> false',
      "read_only.forced.implement={} -> false",
      'read_only.forced.implement={"k":1} -> false',
      'read_only.forced.implement="true" -> false',
      'read_only.forced.implement="false" -> false',
      'read_only.forced.implement="on" -> false',
      'read_only.forced.implement="ON" -> false',
      'read_only.forced.implement=" on " -> false',
      'read_only.forced.implement="inherit" -> false',
      "read_only.forced.implement=1 -> false",
      'thinking.defaults.implement=absent -> "on"',
      'thinking.defaults.implement=null -> "on"',
      'thinking.defaults.implement=true -> "on"',
      'thinking.defaults.implement=false -> "on"',
      'thinking.defaults.implement=0 -> "on"',
      'thinking.defaults.implement=7 -> "on"',
      'thinking.defaults.implement=1.5 -> "on"',
      'thinking.defaults.implement="7" -> "on"',
      'thinking.defaults.implement="" -> "on"',
      'thinking.defaults.implement="x" -> "on"',
      'thinking.defaults.implement=[] -> "on"',
      'thinking.defaults.implement=["a"] -> "on"',
      'thinking.defaults.implement={} -> "on"',
      'thinking.defaults.implement={"k":1} -> "on"',
      'thinking.defaults.implement="true" -> "on"',
      'thinking.defaults.implement="false" -> "on"',
      'thinking.defaults.implement="on" -> "on"',
      'thinking.defaults.implement="ON" -> "on"',
      'thinking.defaults.implement=" on " -> "on"',
      'thinking.defaults.implement="inherit" -> "inherit"',
      'thinking.defaults.implement=1 -> "on"',
    ]);
  });
});

describe("custom agents of an account: saved (validated) and read back for a run", () => {
  beforeEach(() => installerManifesteMcp({ defaultOnCategories: () => [] }));
  afterEach(() => installerManifesteMcp(null));

  const BASE = { name: "helper", prompt: "Do it.", tool_categories: ["fs"] };
  const FIELDS = [
    "name",
    "prompt",
    "description",
    "tool_categories",
    "mcp_server_ids",
    "max_iters",
    "enabled",
    "read_only",
    "thinking",
    "user_browser_session",
  ];
  const EXTRA: [string, unknown][] = [
    ['" Helper "', " Helper "],
    ['["fs", 5, true, null, " GIT ", "", ["x"]]', ["fs", 5, true, null, " GIT ", "", ["x"]]],
    ['[5, true, " id ", "", null, 65 chars]', [5, true, " id ", "", null, "x".repeat(65)]],
    ['"a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f"', "a\u001cb\u0085c\ufeffd\u2028e\t f"],
    ["250", 250],
    ['"inherit"', "inherit"],
  ];
  const saved = (e: Record<string, unknown>): string => outcome(() => validateCustomAgents([e], []));
  const readBack = (e: Record<string, unknown>): string =>
    outcome(() => {
      const roster = agentsRoster([e]);
      const name = [...roster.keys()].find(
        (k) => !["explore", "implement", "verify", "web", "pr"].includes(k),
      );
      const s = name === undefined ? undefined : roster.get(name);
      return s === undefined
        ? null
        : [
            name,
            s.summary,
            s.filterCategories,
            s.maxIters,
            s.mcpServerIds,
            s.readOnlyUser,
            s.thinkingUser,
            s.userBrowser,
          ];
    });

  it("each field in each form", () => {
    // F3.3: posted fields in their own form (text read as text, a list as a list, refused otherwise); stored fields through the entry schema (an unreadable field takes its default, traced).
    const rows = FIELDS.flatMap((f) =>
      [...FORMS, ...EXTRA].map(([l, v]) => {
        // F3.3: the entry is built anew for each row (phase A deleted the key from BASE itself, so every row after `name=absent` had no name).
        const e: Record<string, unknown> = Object.fromEntries(Object.entries(BASE).filter(([k]) => k !== f));
        if (v !== undefined) e[f] = v;
        return `${f}=${l} -> saved=${saved(e)} read=${readBack(e)}`;
      }),
    );
    expect(rows).toStrictEqual([
      "name=absent -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      "name=null -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      "name=true -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      "name=false -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      "name=0 -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      "name=7 -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      "name=1.5 -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      'name="7" -> saved=[{"name":"7","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["7","custom agent",["fs"],80,[],null,null,false]',
      'name="" -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null',
      'name="x" -> saved=[{"name":"x","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["x","custom agent",["fs"],80,[],null,null,false]',
      "name=[] -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      'name=["a"] -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null',
      "name={} -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      'name={"k":1} -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null',
      'name=" Helper " -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'name=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null',
      'name=[5, true, " id ", "", null, 65 chars] -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null',
      'name="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=CustomAgentsError: agent 1 : nom invalide « a\u001cb\u0085c\ufeffd\u2028e\t f » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null',
      "name=250 -> saved=CustomAgentsError: agent 1 : nom invalide «  » (1-32 caractères a-z 0-9 - _, commence et finit par un alphanumérique). read=null",
      'name="inherit" -> saved=[{"name":"inherit","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["inherit","custom agent",["fs"],80,[],null,null,false]',
      "prompt=absent -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      "prompt=null -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      "prompt=true -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      "prompt=false -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      "prompt=0 -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      "prompt=7 -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      "prompt=1.5 -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      'prompt="7" -> saved=[{"name":"helper","description":"","prompt":"7","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'prompt="" -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null',
      'prompt="x" -> saved=[{"name":"helper","description":"","prompt":"x","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      "prompt=[] -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      'prompt=["a"] -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null',
      "prompt={} -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      'prompt={"k":1} -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null',
      'prompt=" Helper " -> saved=[{"name":"helper","description":"","prompt":"Helper","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'prompt=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null',
      'prompt=[5, true, " id ", "", null, 65 chars] -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null',
      'prompt="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=[{"name":"helper","description":"","prompt":"a\\u001cb\u0085c\ufeffd\u2028e\\t f","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      "prompt=250 -> saved=CustomAgentsError: agent 1 (helper) : prompt système requis. read=null",
      'prompt="inherit" -> saved=[{"name":"helper","description":"","prompt":"inherit","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=absent -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=null -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=true -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=false -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=0 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=7 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=1.5 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description="7" -> saved=[{"name":"helper","description":"7","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","7",["fs"],80,[],null,null,false]',
      'description="" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description="x" -> saved=[{"name":"helper","description":"x","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","x",["fs"],80,[],null,null,false]',
      'description=[] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=["a"] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description={} -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description={"k":1} -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=" Helper " -> saved=[{"name":"helper","description":"Helper","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","Helper",["fs"],80,[],null,null,false]',
      'description=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description=[5, true, " id ", "", null, 65 chars] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=[{"name":"helper","description":"a\\u001cb c\ufeffd e f","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","a\\u001cb c\ufeffd e f",["fs"],80,[],null,null,false]',
      'description=250 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'description="inherit" -> saved=[{"name":"helper","description":"inherit","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","inherit",["fs"],80,[],null,null,false]',
      'tool_categories=absent -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs","shell","git"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=null -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs","shell","git"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=true -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=false -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=0 -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=7 -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=1.5 -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories="7" -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories="" -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories="x" -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=[] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs","shell","git"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=["a"] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["a"],"mcp_server_ids":[]}] read=["helper","custom agent",["a"],80,[],null,null,false]',
      'tool_categories={} -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories={"k":1} -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=" Helper " -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs","git"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs","git"],80,[],null,null,false]',
      'tool_categories=[5, true, " id ", "", null, 65 chars] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["id"],"mcp_server_ids":[]}] read=["helper","custom agent",["id"],80,[],null,null,false]',
      'tool_categories="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories=250 -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'tool_categories="inherit" -> saved=CustomAgentsError: agent 1 (helper) : tool_categories doit être une liste. read=["helper","custom agent",["fs","shell","git"],80,[],null,null,false]',
      'mcp_server_ids=absent -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=null -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=true -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=false -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=0 -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=7 -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=1.5 -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids="7" -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids="" -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids="x" -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=[] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=["a"] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":["a"]}] read=["helper","custom agent",["fs"],80,["a"],null,null,false]',
      'mcp_server_ids={} -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids={"k":1} -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=" Helper " -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      // A whole number id reads as its digits; an id of another form (true, a list) is refused at save and skipped at read.
      'mcp_server_ids=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids : identifiant de serveur MCP illisible (texte ou nombre entier attendu). read=["helper","custom agent",["fs"],80,["fs","5","GIT"],null,null,false]',
      'mcp_server_ids=[5, true, " id ", "", null, 65 chars] -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids : identifiant de serveur MCP illisible (texte ou nombre entier attendu). read=["helper","custom agent",["fs"],80,["5","id"],null,null,false]',
      'mcp_server_ids="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids=250 -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'mcp_server_ids="inherit" -> saved=CustomAgentsError: agent 1 (helper) : mcp_server_ids doit être une liste. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=absent -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=null -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=true -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=false -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=0 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=7 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[],"max_iters":7}] read=["helper","custom agent",["fs"],7,[],null,null,false]',
      'max_iters=1.5 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[],"max_iters":1}] read=["helper","custom agent",["fs"],1,[],null,null,false]',
      'max_iters="7" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[],"max_iters":7}] read=["helper","custom agent",["fs"],7,[],null,null,false]',
      'max_iters="" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters="x" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=[] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=["a"] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters={} -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters={"k":1} -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=" Helper " -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=[5, true, " id ", "", null, 65 chars] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'max_iters=250 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[],"max_iters":200}] read=["helper","custom agent",["fs"],200,[],null,null,false]',
      'max_iters="inherit" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=absent -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=null -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=true -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=false -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[],"enabled":false}] read=null',
      'enabled=0 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=7 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=1.5 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled="7" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled="" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled="x" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=[] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=["a"] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled={} -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled={"k":1} -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=" Helper " -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=[5, true, " id ", "", null, 65 chars] -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled=250 -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'enabled="inherit" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=absent -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=null -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=true -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[],"read_only":true}] read=["helper","custom agent",["fs"],80,[],true,null,false]',
      'read_only=false -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[],"read_only":false}] read=["helper","custom agent",["fs"],80,[],false,null,false]',
      'read_only=0 -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=7 -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=1.5 -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only="7" -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only="" -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only="x" -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=[] -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=["a"] -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only={} -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only={"k":1} -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=" Helper " -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=[5, true, " id ", "", null, 65 chars] -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only=250 -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'read_only="inherit" -> saved=CustomAgentsError: agent 1 (helper) : read_only doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=absent -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=null -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=true -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=false -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=0 -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=7 -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=1.5 -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking="7" -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking="" -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking="x" -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=[] -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=["a"] -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking={} -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking={"k":1} -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=" Helper " -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=[5, true, " id ", "", null, 65 chars] -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking=250 -> saved=CustomAgentsError: agent 1 (helper) : thinking doit valoir off, on, inherit. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'thinking="inherit" -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[],"thinking":"inherit"}] read=["helper","custom agent",["fs"],80,[],null,"inherit",false]',
      'user_browser_session=absent -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=null -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=true -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[],"user_browser_session":true}] read=["helper","custom agent",["fs"],80,[],null,null,true]',
      'user_browser_session=false -> saved=[{"name":"helper","description":"","prompt":"Do it.","tool_categories":["fs"],"mcp_server_ids":[]}] read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=0 -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=7 -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=1.5 -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session="7" -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session="" -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session="x" -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=[] -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=["a"] -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session={} -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session={"k":1} -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=" Helper " -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=["fs", 5, true, null, " GIT ", "", ["x"]] -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=[5, true, " id ", "", null, 65 chars] -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session="a\\u001cb\\u0085c\\ufeffd\\u2028e\\t f" -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session=250 -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
      'user_browser_session="inherit" -> saved=CustomAgentsError: agent 1 (helper) : user_browser_session doit être un booléen. read=["helper","custom agent",["fs"],80,[],null,null,false]',
    ]);
  });
});
