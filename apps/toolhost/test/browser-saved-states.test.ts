// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser-saved-states.test.ts — states of browser sessions kept by the host: private files beside the account's /work, for their owner alone and for a time; what the browser kept in /work before is taken over once (real sandbox agent). */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { overrideConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AgentClient } from "../src/files";
import { keepState, savedState, STATE_DAYS, takeOverFormerData } from "../src/mcp/browser/saved-states";
import { BacTest, dossierTemporaire, PYTHON } from "./files/aides";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OLD = "0f8fad5b-d9cb-469f-a165-70867728950f";
const STATE = { cookies: [{ name: "sid", value: "v" }], origins: [] };

let root = "";
let sandbox: BacTest;
let undo: (() => unknown)[] = [];

beforeEach(() => {
  const [folder, cleanup] = dossierTemporaire("elpis-states-");
  root = folder;
  sandbox = new BacTest(root, "alice");
  undo = [overrideConfig({ SANDBOX_DIR: path.join(root, "sb") }), () => sandbox.arreter(), cleanup];
});
afterEach(async () => {
  for (const step of undo) await step();
});

const states = (): string => path.join(sandbox.P, ".elpis-browser");
const write = (name: string, text: string): void => {
  const file = path.join(sandbox.sandboxPath, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

describe("states of browser sessions", () => {
  it("a session id that leaves the folder is not written", () => {
    expect(keepState("alice", "alice", "x/../../../escape", STATE)).toBe(false);
    expect(readdirSync(root, { recursive: true }).filter((f) => String(f).includes("escape"))).toEqual([]);
  });

  it("kept in private files out of /work, read by their owner alone", () => {
    keepState("alice", "alice", ID, STATE);
    expect(savedState("alice", "alice", ID)).toEqual(STATE);
    expect(readdirSync(states())).toEqual([`state_alice__${ID}.json`]);
    expect(statSync(states()).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(states(), `state_alice__${ID}.json`)).mode & 0o777).toBe(0o600);
    expect(readdirSync(sandbox.sandboxPath)).toEqual([]);
    for (const [owner, id] of [
      ["s_0123456789abcdef0123456789abcdef", ID],
      ["alice", OLD],
      ["alice", "../../../etc/passwd"],
      ["alice", ""],
    ] as const)
      expect(savedState("alice", owner, id), id).toBeNull();
  });

  it("past its age, a state is not loaded, and goes when another one is saved", () => {
    keepState("alice", "alice", OLD, STATE);
    const file = path.join(states(), `state_alice__${OLD}.json`);
    const before = Date.now() / 1000 - STATE_DAYS * 86_400 - 60;
    utimesSync(file, before, before);
    expect(savedState("alice", "alice", OLD)).toBeNull();
    keepState("alice", "alice", ID, STATE);
    expect(readdirSync(states())).toEqual([`state_alice__${ID}.json`]);
  });

  it.skipIf(!PYTHON)(
    "data kept in /work before: states and references taken over, the folder removed",
    async () => {
      const agent = new AgentClient(sandbox);
      await takeOverFormerData(agent, "alice");
      expect(existsSync(states())).toBe(false);
      write(`.elpis-browser/cookies/state_alice__${ID}.json`, JSON.stringify(STATE));
      write(".elpis-browser/cookies/notes.txt", "not a state");
      write(".elpis-browser/baselines/alice/home.png", "png");
      write(".elpis-browser/service.log", "log");
      // Above the 1 MiB that a grouped read gives.
      const large = JSON.stringify({ cookies: [], origins: [{ origin: "x".repeat(3 << 20) }] });
      write(`.elpis-browser/cookies/state_alice__${OLD}.json`, large);
      await takeOverFormerData(agent, "alice");
      expect(savedState("alice", "alice", ID)).toEqual(STATE);
      expect(readFileSync(path.join(states(), `state_alice__${OLD}.json`), "utf8")).toBe(large);
      expect(readdirSync(states())).toHaveLength(2);
      expect(readdirSync(sandbox.sandboxPath)).toEqual(["baselines"]);
      expect(readFileSync(path.join(sandbox.sandboxPath, "baselines/alice/home.png"), "utf8")).toBe("png");
    },
  );

  it.skipIf(!PYTHON)(
    "a baselines folder of the account takes the references beside its files; what cannot move stays",
    async () => {
      write("baselines/mine.txt", "mine");
      write(".elpis-browser/baselines/alice/home.png", "png");
      await takeOverFormerData(new AgentClient(sandbox), "alice");
      expect(readdirSync(path.join(sandbox.sandboxPath, "baselines")).sort()).toEqual(["alice", "mine.txt"]);
      write(".elpis-browser/baselines/alice/home.png", "other");
      await expect(takeOverFormerData(new AgentClient(sandbox), "alice")).rejects.toThrow();
      const reference = (folder: string): string =>
        readFileSync(path.join(sandbox.sandboxPath, folder, "alice/home.png"), "utf8");
      expect([reference("baselines"), reference(".elpis-browser/baselines")]).toEqual(["png", "other"]);
    },
  );

  it("a state that cannot be written or read: false, or none, never an error with a path of the host", () => {
    mkdirSync(path.dirname(states()), { recursive: true });
    writeFileSync(states(), "a file in the place of the folder");
    expect(keepState("alice", "alice", ID, STATE)).toBe(false);
    expect(savedState("alice", "alice", ID)).toBeNull();
  });
});
