// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/approval-card.test.ts — words of the approval card: a title that names what is approved, the details, what a lasting answer covers, the exact action, for each reason and tool. */
import { APPROVAL_RULES } from "@elpis/contracts";
import { describe, expect, it } from "vitest";

import { describeCard } from "../../../src/features/chat/core/approval-card";
import type { Approval } from "../../../src/features/chat/core/state";
import { approvalLabel } from "../../../src/features/common/approval-label";

const card = (o: Partial<Approval>) =>
  describeCard({
    chatId: "c",
    callId: "k1",
    tool: "execute_shell",
    reasons: [],
    ports: [],
    args: {},
    step: 1,
    steps: 1,
    scopes: ["once"],
    answer: null,
    ...o,
  });
const action = (o: Partial<Approval>): string =>
  card(o)
    .action.map((p) => p.text)
    .join("");
const toned = (o: Partial<Approval>): [string, string][] =>
  card(o).action.flatMap((p): [string, string][] => (p.tone ? [[p.tone, p.text]] : []));

describe("title and details", () => {
  it.each<[string, Partial<Approval>, string, string]>([
    [
      "a host of the network",
      { reasons: ["network_lan:10.0.0.5"], ports: [3000] },
      "Accès réseau : 10.0.0.5",
      "Autorisation requise · réseau local, port 3000",
    ],
    [
      "several hosts and ports, of both kinds",
      { reasons: ["network_lan:10.0.0.5", "network_internet:1.1.1.1"], ports: [443, 8443] },
      "Accès réseau : 10.0.0.5, 1.1.1.1",
      "Autorisation requise · réseau local et Internet, ports 443 et 8443",
    ],
    [
      "a connection of a running command",
      { callId: "k1#2", reasons: ["network_lan:10.0.0.5"], ports: [5432] },
      "Accès réseau : 10.0.0.5",
      "Autorisation requise · réseau local, port 5432, demandé par la commande",
    ],
    [
      "a connection that several commands may ask for",
      {
        callId: "k1#1",
        reasons: ["network_lan:10.0.0.5"],
        ports: [443],
        args: { commands: ["curl 10.0.0.5", "./sync"] },
      },
      "Accès réseau : 10.0.0.5",
      "Autorisation requise · réseau local, port 443, 2 commandes concernées",
    ],
    [
      "a connection asked for by a page of the browser",
      { callId: "k1#1", tool: "pw_act", reasons: ["network_internet:b.example"], ports: [443] },
      "Accès réseau : b.example",
      "Autorisation requise · Internet, port 443, demandé par la page",
    ],
    [
      "a connection of a Git tool",
      { callId: "k1#1", tool: "git_start_work", reasons: ["network_internet:git.example"], ports: [443] },
      "Accès réseau : git.example",
      "Autorisation requise · Internet, port 443",
    ],
    [
      "a push, as a draft unless it says otherwise",
      { tool: "git_submit", reasons: ["git_push:client-portail"], args: { title: "Fix VAT" } },
      "Push Git : client-portail",
      "Autorisation requise · pull request en brouillon",
    ],
    [
      "a push that is no draft",
      { tool: "git_submit", reasons: ["git_push:client-portail"], args: { draft: false } },
      "Push Git : client-portail",
      "Autorisation requise · pull request",
    ],
    [
      "a push whose draft is refused in letters, as the tool reads them",
      { tool: "git_submit", reasons: ["git_push:client-portail"], args: { draft: "False" } },
      "Push Git : client-portail",
      "Autorisation requise · pull request",
    ],
    [
      "a sensitive file read",
      { tool: "read_file", reasons: ["sensitive:.env"], args: { path: "/work/app/.env" } },
      "Fichier sensible : .env",
      "Autorisation requise · lecture",
    ],
    [
      "a sensitive file in a command: the command says what it does",
      { reasons: ["sensitive:.env"], args: { command: "cat .env" } },
      "Fichier sensible : .env",
      "Autorisation requise",
    ],
    [
      "a command type of an own rule, and another reason",
      { reasons: ["type:delete", "sensitive:.env"], args: { command: "rm .env" } },
      "Suppression de fichiers",
      "Autorisation requise · règle personnelle · Fichier sensible : .env",
    ],
    [
      "an own rule",
      { reasons: ["command:npm publish*"], args: { command: "npm publish" } },
      "Règle personnelle : npm publish*",
      "Autorisation requise · règle personnelle",
    ],
    [
      "a tool of an MCP server",
      { tool: "db_purge", reasons: ["mcp_destructive:db_purge"] },
      "Outil MCP : db_purge",
      "Autorisation requise · marqué destructif par son serveur",
    ],
    [
      "a skill",
      { tool: "skill_delete", reasons: ["memory_skills:recette"], args: { name: "recette" } },
      "Suppression de skill : recette",
      "Autorisation requise · réversible",
    ],
    [
      "the memory",
      { tool: "memory", reasons: ["memory_skills.rewrite:user"] },
      "Réécriture de la mémoire",
      "Autorisation requise · réversible",
    ],
    [
      "Manual mode",
      { tool: "edit_file", reasons: ["step:edit_file"], args: { path: "a.ts" } },
      "Modification de fichier",
      "Autorisation requise · mode Manuel",
    ],
    [
      "Manual mode, a background task",
      { tool: "shell_job", reasons: ["step:shell_job"], args: { action: "start", command: "npm test" } },
      "Tâche de fond",
      "Autorisation requise · mode Manuel",
    ],
    [
      "Manual mode, a tool without a name of its own",
      { tool: "db_query", reasons: ["step:db_query"] },
      "Outil : db_query",
      "Autorisation requise · mode Manuel",
    ],
  ])("%s", (_, a, title, details) => {
    expect(card(a)).toMatchObject({ title, details });
  });

  it("more than three targets are counted, and a lasting answer names what it covers", () => {
    const reasons = ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5"].map(
      (h) => `network_lan:${h}`,
    );
    expect(card({ reasons }).title).toBe("Accès réseau : 10.0.0.1, 10.0.0.2, 10.0.0.3 +2");
    expect(card({ reasons: ["type:delete", "sensitive:.env"] }).covers).toBe("Suppression de fichiers, .env");
  });

  it("each rule has its words; one the interface does not know shows its id", () => {
    for (const rule of APPROVAL_RULES) expect(approvalLabel(`${rule}:x`).kind).not.toBe(rule);
    expect(approvalLabel("camera:front")).toEqual({ kind: "camera", name: "front", whole: false });
  });
});

describe("action", () => {
  it("a command as it is, what the card is about set apart, without the settings of its call", () => {
    const a = {
      reasons: ["network_lan:10.0.0.5"],
      args: { command: "curl http://10.0.0.5:3000/", cwd: "/work", timeout_sec: 30, on_timeout: "kill" },
    };
    expect(action(a)).toBe("curl http://10.0.0.5:3000/\ncwd: /work");
    expect(toned(a)).toEqual([["strong", "10.0.0.5"]]);
    expect(card(a).shell).toBe(true);
    expect(toned({ reasons: ["sensitive:.env.*"], args: { command: "cat .env.local" } })).toEqual([
      ["strong", ".env."],
    ]);
  });

  it("each command that may ask for a connection on its line", () => {
    const args = { commands: ["curl nas.lan/a", "./sync\n--all"], host: "db.lan" };
    const o = { callId: "k1#1", reasons: ["network_lan:nas.lan"], args };
    expect(card(o).shell).toBe(true);
    expect(action(o)).toBe("curl nas.lan/a\n$ ./sync\n--all");
    expect(toned(o)).toEqual([["strong", "nas.lan"]]);
    // The argument of that name of another tool is shown with the others.
    expect(action({ tool: "run_remote", args })).toBe(
      `commands: ${JSON.stringify(args.commands)}\nhost: db.lan`,
    );
  });

  it("the browser: the address and each step, without the number of its session; two of its calls are no command", () => {
    const url = "https://a.example/";
    expect(action({ tool: "pw_session", args: { action: "start", url } })).toBe(`action: start\nurl: ${url}`);
    const actions = [
      { do: "goto", url },
      { do: "click", target: "text=Next" },
    ];
    expect(action({ tool: "pw_chain", args: { session_id: "s1", actions } })).toBe(
      `actions: ${JSON.stringify(actions[0])}\nactions: ${JSON.stringify(actions[1])}`,
    );
    const two = { callId: "k1#1", tool: "pw_act", args: { commands: ['pw_act {"ref":"e1"}', "pw_find {}"] } };
    expect(action(two)).toBe('pw_act {"ref":"e1"}\npw_find {}');
    expect(card(two).shell).toBe(false);
  });

  it("a script of a skill with its arguments", () => {
    const a = { tool: "skill_run_script", args: { name: "pdf", script: "fill.py", args: ["in.pdf", "a b"] } };
    expect(action(a)).toBe('pdf/fill.py in.pdf "a b"');
    expect(card(a).shell).toBe(true);
  });

  it("a file with the lines an edit takes out and puts in; another kind of edit says all it does", () => {
    const a = {
      tool: "edit_file",
      args: { action: "str_replace", path: "src/a.ts", old_str: "a\nb", new_str: "c", expected_sha256: "0f" },
    };
    expect(action(a)).toBe("src/a.ts\n- a\n- b\n+ c");
    expect(toned(a).map(([tone]) => tone)).toEqual(["strong", "minus", "plus"]);
    expect(card(a).shell).toBe(false);
    expect(
      action({
        tool: "edit_file",
        args: {
          path: "a",
          action: "multi",
          edits: [
            { action: "str_replace", old_str: "x", new_str: "y" },
            { action: "regex", pattern: ".*", replacement: "" },
            "?",
          ],
        },
      }),
    ).toBe('a\n- x\n+ y\naction: regex\npattern: .*\nreplacement: ""\n?');
  });

  it("a pull request of Manual mode names its repository and says it is a draft", () => {
    const a = { tool: "git_submit", reasons: ["step:git_submit"], args: { repo: "app", title: "Fix VAT" } };
    expect(card(a).details).toBe("Autorisation requise · mode Manuel, pull request en brouillon");
    expect(action(a)).toBe("Fix VAT\nrepo: app");
  });

  it("two notes of the memory are named once", () => {
    const reasons = ["memory_skills.remove:user", "memory_skills.remove:project"];
    expect(card({ tool: "memory", reasons })).toMatchObject({
      title: "Suppression de note",
      covers: "Suppression de note",
    });
  });

  it("a file written with its content, a pull request with its text", () => {
    expect(action({ tool: "write_file", args: { path: "a.md", content: "# A\n" } })).toBe("a.md\n# A\n");
    expect(
      action({
        tool: "git_submit",
        reasons: ["git_push:app"],
        args: { repo: "app", title: "Fix VAT", body: "Rounding.", base: "main", draft: true },
      }),
    ).toBe("Fix VAT\nbase: main\nRounding.");
  });

  it("any other tool: each argument, even empty; none: what it is about", () => {
    expect(
      action({ tool: "db_query", args: { sql: "select 1", rows: 5, deep: { a: [1] }, where: "" } }),
    ).toBe('sql: select 1\nrows: 5\ndeep: {"a":[1]}\nwhere: ""');
    expect(action({ tool: "db_note", args: { content: "x" } })).toBe("content: x");
    expect(action({ tool: "shell_job", args: { action: "stop", job_id: "j1" } })).toBe(
      "action: stop\njob_id: j1",
    );
    expect(action({ tool: "db_purge", reasons: ["mcp_destructive:db_purge"] })).toBe("db_purge");
    expect(action({ callId: "k#1", reasons: ["network_lan:10.0.0.5"], ports: [22] })).toBe("10.0.0.5:22");
  });

  it("a long action is cut and says by how much; what hides or reorders a text is written out", () => {
    const text = action({ args: { command: "x".repeat(20_005) } });
    expect(text.endsWith("\n… 5 caractères de plus")).toBe(true);
    expect(action({ args: { command: "rm a\u202Etxt.exe\u200B\tb" } })).toBe(
      "rm a\\u{202e}txt.exe\\u{200b}\tb",
    );
  });
});
