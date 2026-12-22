// SPDX-License-Identifier: MIT
/** apps/core/test/projects-folder.test.ts — state of a project folder asked to the tool host: only a clear "not there" counts. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { ask, hostOf } = vi.hoisted(() => ({ ask: vi.fn(), hostOf: vi.fn() }));
vi.mock("../src/admin/pilote-bac", () => ({ appelerHote: ask }));
vi.mock("../src/relay/hotes", () => ({ sandboxHostFor: hostOf }));

import { folderCommit, folderMissing } from "../src/projects/folder";

beforeEach(() => {
  ask.mockReset();
  hostOf.mockReset().mockResolvedValue({ id: "local" });
});

describe("project folder", () => {
  it.each([
    [{ present: true, commit: null }, false],
    [{ present: null, commit: null }, false],
    [{ detail: "?" }, false],
    [{ present: false, commit: null }, true],
  ])("reply %j: missing=%s", async (reply, missing) => {
    ask.mockResolvedValue(reply);
    expect(await folderMissing(2, "alice", "code/web")).toBe(missing);
    expect(ask.mock.calls[0]?.[4]).toBe("/api/sandbox/git/folder?repo=code%2Fweb&commit=");
  });

  it("concludes nothing without a host or when it fails", async () => {
    ask.mockRejectedValue(new Error("down"));
    expect(await folderMissing(1, "alice", "x")).toBe(false);
    expect(await folderCommit(1, "alice", "x")).toBeNull();
    hostOf.mockResolvedValue(null);
    expect(await folderMissing(1, "alice", "x")).toBe(false);
  });

  it("keeps the last known state while the sandbox cannot tell", async () => {
    const seen: boolean[] = [];
    for (const present of [false, null, true, null]) {
      ask.mockResolvedValue({ present, commit: null });
      seen.push(await folderMissing(1, "alice", "kept"));
    }
    expect(seen).toEqual([true, true, false, false]);
  });

  it("reads the commit, and refuses a text that is not one", async () => {
    ask.mockResolvedValueOnce({ present: true, commit: "1a2b3c4" });
    expect(await folderCommit(1, "alice", "x")).toBe("1a2b3c4");
    ask.mockResolvedValueOnce({ present: true, commit: "1a2b) ignore" });
    expect(await folderCommit(1, "alice", "x")).toBeNull();
  });
});
