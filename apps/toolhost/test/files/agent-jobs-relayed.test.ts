// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/agent-jobs-relayed.test.ts — job cards and events come back from files of the sandbox (`.bg/`): one that does not parse is skipped, the list and the watch go on, the cursor moves past it. Against the real agent. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AgentClient } from "../../src/files/agent";
import { BacTest, dossierTemporaire, PYTHON } from "./aides";

let root: string;
let cleanup: () => void;
let bac: BacTest;

beforeEach(() => {
  [root, cleanup] = dossierTemporaire("elpis-agent-relayed-");
  bac = new BacTest(root);
  mkdirSync(path.join(bac.sandboxPath, ".bg"));
});

afterEach(async () => {
  await bac.arreter();
  cleanup();
});

const event = (seq: number): string =>
  JSON.stringify({
    seq,
    job_id: "j-0000000c",
    ts: 1.5,
    trigger: "exit",
    spec: "exit",
    state: "exited",
    exit_code: 0,
    signal: null,
    duration_s: 1,
    line: null,
    context: null,
    tail: [],
    log_lines: 0,
    log_bytes: 0,
    by: null,
    still_running: false,
  });

const card = (id: string, logLines: number): string =>
  JSON.stringify({
    id,
    state: "exited",
    pid: 0,
    command: "x",
    wake_on: ["exit"],
    exit_code: 0,
    created_at: 1.5,
    started_at: 1.5,
    ended_at: 2.5,
    log_lines: logLines,
    log_bytes: 3,
  });

describe.skipIf(!PYTHON)("relayed job files read by the real agent", () => {
  it("watch: an event that does not parse is skipped and the cursor ends past it", async () => {
    writeFileSync(
      path.join(bac.sandboxPath, ".bg", "jobs-events.ndjson"),
      [event(1), '{"seq":5,"job_id":"j-0000000c"}', event(7)].join("\n") + "\n",
    );
    const c = new AgentClient(bac);
    const first = await c.jobsWatch(0, { waitS: 1 });
    expect(first.events.map((e) => e.seq)).toEqual([1, 7]);
    expect(first.done.last_seq).toBe(7);
    const second = await c.jobsWatch(first.done.last_seq, { waitS: 0 });
    expect(second.events).toEqual([]);
    expect(second.done.last_seq).toBe(7);
  });

  it("watch: a log made only of an unreadable event still moves the cursor", async () => {
    writeFileSync(
      path.join(bac.sandboxPath, ".bg", "jobs-events.ndjson"),
      '{"seq":5,"job_id":"j-0000000c"}\n',
    );
    const r = await new AgentClient(bac).jobsWatch(0, { waitS: 0 });
    expect(r.events).toEqual([]);
    expect(r.done.last_seq).toBe(5);
  });

  it("list: a card that does not parse is skipped, the others are kept", async () => {
    writeFileSync(path.join(bac.sandboxPath, ".bg", "job-j-0000000b.json"), card("j-0000000b", -1));
    writeFileSync(path.join(bac.sandboxPath, ".bg", "job-j-0000000c.json"), card("j-0000000c", 1));
    const c = new AgentClient(bac);
    expect((await c.jobsList()).map((j) => j.id)).toEqual(["j-0000000c"]);
    expect((await c.jobsStatus()).map((j) => j.id)).toEqual(["j-0000000c"]);
  });
});
