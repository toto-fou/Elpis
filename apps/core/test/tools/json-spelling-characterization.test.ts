// SPDX-License-Identifier: MIT
/** apps/core/test/tools/json-spelling-characterization.test.ts — JSON the tools write for the model (envelopes, task summary block, resume records on disk) and read (MCP text results, resume records): spelling, floats, non-finite numbers, long integers, invalid text. */
import "../moteur-environnement";

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Bilan } from "../../src/tools/builtin/task/bilan";
import { rendreTache } from "../../src/tools/builtin/task/bilan";
import { cheminEnregistrement, get, put } from "../../src/tools/builtin/task/magasin-reprise";
import { executerOutilMcp, pickToolPayload, toolTimeoutJson } from "../../src/tools/mcp/clients";

const texte = (text: string): Parameters<typeof pickToolPayload>[0] => ({
  content: [{ type: "text", text }],
});

describe("envelopes the model reads", () => {
  it("timeout and unknown tool", async () => {
    expect(toolTimeoutJson("t", 5)).toBe(
      '{"ok": false, "error": "timeout", "message": "Tool \'t\' did not answer within 5 s: the wait was abandoned and it may still be running on the server.", ' +
        '"fix": "Check the state (files, repository, processes) before retrying, then retry a narrower or faster action, or split the work into smaller steps."}',
    );
    expect(await executerOutilMcp(new Map(), "zz", {}, { timeoutS: 1 })).toMatch(
      /^\{"ok": false, "error": "tool_not_available", "message": "zz is not available/u,
    );
  });
});

describe("MCP text result read as JSON", () => {
  it("a float written 1.0, a long integer, a bare NaN, text that is not JSON", () => {
    expect(pickToolPayload(texte('{"f": 1.0, "s": "é", "n": 12345678901234567890}'))).toStrictEqual({
      f: 1,
      s: "é",
      n: 12345678901234567000,
    });
    expect(pickToolPayload(texte('{"z": NaN}'))).toStrictEqual({ z: Number.NaN });
    expect(pickToolPayload(texte("{"))).toBe("{");
  });
});

describe("task summary block", () => {
  it("non-ASCII, floats, angle brackets escaped", () => {
    const bilan: Bilan = {
      status: "done",
      tool_calls: 1,
      tool_calls_total: 1,
      iterations: 2,
      resumed: false,
      duration_s: 1.5,
      files_changed: [],
      git: { commits: [] },
      errors: 0,
      read_only: false,
      remaining_work: "é <b>",
      report_chars: 3,
    };
    expect(rendreTache("c1", "done", bilan, "ok")).toBe(
      '<task id="c1" state="done">\n' +
        '<task_meta>{"status": "done", "tool_calls": 1, "tool_calls_total": 1, "iterations": 2, "resumed": false, ' +
        '"duration_s": 1.5, "files_changed": [], "git": {"commits": []}, "errors": 0, "read_only": false, ' +
        '"remaining_work": "é \\u003cb\\u003e", "report_chars": 3}</task_meta>\n' +
        "<task_result>\nok\n</task_result>\n</task>",
    );
  });
});

describe("resume records on disk", () => {
  let dossier = "";
  beforeEach(() => {
    dossier = mkdtempSync(path.join(tmpdir(), "elpis-resume-json-"));
    process.env["ELPIS_TASK_RESUME_DIR"] = path.join(dossier, "store");
  });
  afterEach(() => {
    delete process.env["ELPIS_TASK_RESUME_DIR"];
    rmSync(dossier, { recursive: true, force: true });
  });

  it("written: non-ASCII, a float; read back: a bare NaN, text that is not JSON", () => {
    const ts = Math.floor(Date.now() / 1000);
    expect(put("alice", "c1", { ts, messages: [{ role: "user", content: "é" }], f: 1.5 })).toBe(true);
    const p = cheminEnregistrement("alice", "c1");
    expect(readFileSync(p, "utf8")).toBe(
      `{"ts": ${ts}, "messages": [{"role": "user", "content": "é"}], "f": 1.5}`,
    );
    expect(get("alice", "c1", 3600)).toStrictEqual({
      ts,
      messages: [{ role: "user", content: "é" }],
      f: 1.5,
    });
    writeFileSync(p, `{"ts": ${ts}, "z": NaN}`);
    expect(get("alice", "c1", 3600)).toStrictEqual({ ts, z: Number.NaN });
    writeFileSync(p, "{");
    expect(get("alice", "c1", 3600)).toBeNull();
  });
});
