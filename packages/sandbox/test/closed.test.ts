// SPDX-License-Identifier: MIT
/** packages/sandbox/test/closed.test.ts — what the host asks of the container to close the paths of the rules, and remembers of it; the scripts themselves run in a real one (apps/toolhost/test/closed-e2e.test.ts). */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CLOSE_SCRIPT, CLOSED_ID, closeOnly, readClosed, reopenCommand, SUDO_SCRIPT } from "../src/closed";
import { CLOSED_MARKER } from "../src/work";
import { dossierTemporaire } from "./aides";

const ASSISTANT = "10001:10001";
let work = "";
let clean: () => void = () => undefined;
let steps: string[][] = [];
/** Inode the container gives of a path; absent: nothing is there. */
let inodes: Record<string, string> = {};

/** Sandbox whose root steps are written down; those that close answer with `inodes`. */
const sandbox = () => ({
  sandboxPath: work,
  accountUser: () => ASSISTANT,
  started: async () => "c1",
  rootStep: async (argv: readonly string[]) => {
    steps.push([...argv]);
    return argv[0] === "sh"
      ? argv
          .slice(4)
          .map((p) => `${inodes[p] ?? ""}\n`)
          .join("")
      : "";
  },
});
const closing = (...paths: string[]): string[] => ["sh", "-c", CLOSE_SCRIPT, ASSISTANT, ...paths];
/** Everything given back, `sudo` last. */
const reopening = [reopenCommand(ASSISTANT, null), ["sh", "-c", SUDO_SCRIPT]];
const paths = () => readClosed(work).paths;
const marker = (): string => path.join(path.dirname(work), CLOSED_MARKER);

beforeEach(() => {
  const [tmp, remove] = dossierTemporaire("elpis-closed-");
  work = path.join(tmp, "alice", "work");
  clean = remove;
  steps = [];
  inodes = { "/work/app": "41", "/work/.env": "42" };
  mkdirSync(path.join(work, "app"), { recursive: true });
});
afterEach(() => clean());

describe("closeOnly", () => {
  it("nothing to close, nothing closed: the container is not entered", async () => {
    await closeOnly(sandbox(), []);
    expect(steps).toEqual([]);
    expect(paths()).toEqual({});
  });

  it("closes, remembers the inodes found, and gives back what no rule closes any more, wherever it was moved", async () => {
    await closeOnly(sandbox(), ["/work/app", "/work/.env", "/work/later"]);
    expect(steps.splice(0)).toEqual([closing("/work/app", "/work/.env", "/work/later")]);
    expect(paths()).toEqual({ "/work/app": ["41"], "/work/.env": ["42"], "/work/later": [] });
    // Saved by an editor: another file under the same name, the former one is remembered too.
    inodes["/work/.env"] = "43";
    await closeOnly(sandbox(), ["/work/.env", "/work/later"]);
    expect(steps.splice(0)).toEqual([reopenCommand(ASSISTANT, ["41"]), closing("/work/.env", "/work/later")]);
    expect(paths()).toEqual({ "/work/.env": ["42", "43"], "/work/later": [] });
    await closeOnly(sandbox(), ["/work/.env"]);
    expect(steps.splice(0)).toEqual([closing("/work/.env")]);
    await closeOnly(sandbox(), []);
    expect(steps.splice(0)).toEqual(reopening);
    expect(paths()).toEqual({});
  });

  it("a container that fails leaves what it began on the record: the next call starts again, or gives all of it back", async () => {
    const failing = { ...sandbox(), rootStep: () => Promise.reject(new Error("no container")) };
    await expect(closeOnly(failing, ["/work/app"])).rejects.toThrow("no container");
    expect(readClosed(work)).toEqual({ container: "", paths: { "/work/app": [] } });
    await closeOnly(sandbox(), ["/work/.env"]);
    expect(steps.splice(0)).toEqual([reopenCommand(ASSISTANT, null), closing("/work/.env")]);
    await expect(closeOnly(failing, ["/work/app", "/work/.env"])).rejects.toThrow("no container");
    await closeOnly(sandbox(), []);
    expect(steps.splice(0)).toEqual(reopening);
    expect(readClosed(work)).toEqual({ container: "c1", paths: {} });
  });

  it("an unreadable record closes no path by itself, and is sorted out by the next call", async () => {
    for (const text of ["{", '{"container":"c1","paths":{"/work/app":["x"]}}', "[]"]) {
      writeFileSync(marker(), text);
      expect(paths()).toEqual({ "?": [] });
      await closeOnly(sandbox(), []);
      expect(JSON.parse(readFileSync(marker(), "utf8"))).toEqual({ container: "c1", paths: {} });
    }
    expect(steps).toEqual([...reopening, ...reopening, ...reopening]);
  });
});

it("reopenCommand: everything closed, or these inodes only", () => {
  const all = reopenCommand(ASSISTANT, null);
  expect(all.slice(0, all.indexOf("-exec"))).toEqual([
    "find",
    "/work",
    "-xdev",
    "-ignore_readdir_race",
    "-uid",
    String(CLOSED_ID),
  ]);
  const some = reopenCommand(ASSISTANT, ["7", "8"]);
  expect(some.slice(6, some.indexOf("-exec"))).toEqual(["(", "-inum", "7", "-o", "-inum", "8", ")"]);
  expect(some.slice(-4)).toEqual([ASSISTANT, "7 8", "{}", ";"]);
});
