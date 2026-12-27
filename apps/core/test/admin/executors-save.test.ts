// SPDX-License-Identifier: MIT
/** apps/core/test/admin/executors-save.test.ts — saving the executors section: what a request that omits a key keeps from the stored section, and how the tool host's replies are read. */
import { describe, expect, it } from "vitest";

import { configAssainie } from "../../src/admin/executeurs";
import {
  importedFileCount,
  labelUserId,
  runningContainerRows,
  stoppedContainerNames,
} from "../../src/admin/host-replies-schema";
import { hostErrorDetail } from "../../src/sandbox/host-replies-schema";

describe("configAssainie: keys the request omits come from the stored section as the sandbox reads it", () => {
  it("a stored boolean word is read as written; an unreadable one refuses sudo", () => {
    expect(configAssainie({}, { allow_sudo: "false" }, [])["allow_sudo"]).toBe(false);
    expect(configAssainie({}, { allow_sudo: "oui" }, [])["allow_sudo"]).toBe(true);
    expect(configAssainie({}, { allow_sudo: "maybe" }, [])["allow_sudo"]).toBe(false);
    expect(configAssainie({}, { allow_sudo: null }, [])["allow_sudo"]).toBe(false);
    expect(configAssainie({}, {}, [])["allow_sudo"]).toBe(true);
  });

  it("a stored runtime or option list the sandbox cannot read is written back as stored", () => {
    const stored = { runtime: 5, extra_run_args: ["--shm-size", 2] };
    const kept = configAssainie({}, stored, []);
    expect([kept["runtime"], kept["extra_run_args"]]).toEqual([5, ["--shm-size", 2]]);
    const replaced = configAssainie({ runtime: "runc", extra_run_args: ["--shm-size", "2g"] }, stored, []);
    expect([replaced["runtime"], replaced["extra_run_args"]]).toEqual(["runc", ["--shm-size", "2g"]]);
  });

  it("an unreadable stored runtime or option list is never emptied by the empty value the screen showed", () => {
    const stored = { runtime: 5, extra_run_args: ["--shm-size", 2] };
    expect(() => configAssainie({ runtime: "", extra_run_args: ["--shm-size", "2g"] }, stored, [])).toThrow(
      /runtime/u,
    );
    expect(() => configAssainie({ runtime: "runc", extra_run_args: [] }, stored, [])).toThrow(
      /extra_run_args/u,
    );
    expect(() => configAssainie({ runtime: "runc", extra_run_args: ["  "] }, stored, [])).toThrow(
      /extra_run_args/u,
    );
    expect(configAssainie({ runtime: "", extra_run_args: [] }, {}, [])["runtime"]).toBe("");
  });

  it("readable stored values are kept: exec_user, runtime, options", () => {
    const kept = configAssainie(
      {},
      { exec_user: "1:2", runtime: " runc ", extra_run_args: ["--shm-size", "2g"] },
      [],
    );
    expect([kept["exec_user"], kept["runtime"], kept["extra_run_args"]]).toEqual([
      "1:2",
      "runc",
      ["--shm-size", "2g"],
    ]);
  });

  it("a stored section that is not an object is refused, an absent or null one reads as the defaults", () => {
    for (const bad of ["x", ["x"], 5, true])
      expect(() => configAssainie({}, bad, [])).toThrow(/not an object/u);
    for (const none of [undefined, null])
      expect(configAssainie({}, none, [])["exec_user"]).toBe("10001:10001");
  });
});

describe("tool host replies", () => {
  it("running containers: rows of texts, any other item skipped, no list is null", () => {
    expect(runningContainerRows({ containers: [["a", "1"], "x", [1], ["b"]] })).toEqual([["a", "1"], ["b"]]);
    for (const bad of [null, [], "x", {}, { containers: "x" }]) expect(runningContainerRows(bad)).toBeNull();
  });

  it("stopped names: texts only", () => {
    expect(stoppedContainerNames({ stopped: ["a", 1, null, "b"] })).toEqual(["a", "b"]);
    for (const bad of [null, {}, { stopped: "a" }, []]) expect(stoppedContainerNames(bad)).toEqual([]);
  });

  it("account label: ASCII digits only", () => {
    expect([" 12 ", "0", "x", "", "1_0", "+5", "١٢", "9".repeat(30)].map(labelUserId)).toEqual([
      12,
      0,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("imported file count: absent or null is none, a count is kept, anything else is refused", () => {
    expect([{}, { files: null }, { files: 3 }, null].map(importedFileCount)).toEqual([0, 0, 3, 0]);
    for (const bad of [{ files: "3" }, { files: 1.5 }, { files: -1 }, { files: [] }])
      expect(() => importedFileCount(bad)).toThrow();
  });

  it("error detail: text only", () => {
    expect([{ detail: "boom" }, { detail: 5 }, {}, null, []].map(hostErrorDetail)).toEqual([
      "boom",
      null,
      null,
      null,
      null,
    ]);
  });
});
