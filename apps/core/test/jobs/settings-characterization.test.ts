// SPDX-License-Identifier: MIT
/** apps/core/test/jobs/settings-characterization.test.ts — what the `executors.jobs` section of config.json gives for each form of a key and of the section. */
import { configFileOf } from "@elpis/config";
import { describe, expect, it } from "vitest";

import { DEFAUTS_JOBS, reglagesJobsDepuis } from "../../src/jobs/reglages";
import type { ReglagesJobs } from "../../src/jobs/reglages";

/** The settings the section gives. */
function read(section: unknown): ReglagesJobs {
  return reglagesJobsDepuis(configFileOf({ executors: { jobs: section } }).executors.jobs);
}

describe("one key of the jobs section", () => {
  // form of max_per_chat (default 3, bounds 1..50) -> value
  const FORMS: [string, unknown, number][] = [
    ["a whole number", 7, 7],
    ["lower bound", 1, 1],
    ["upper bound", 50, 50],
    ["below the bounds", 0, 3],
    ["above the bounds", 51, 3],
    ["negative", -4, 3],
    ["integer text", "7", 7],
    ["padded integer text", " 7 ", 7],
    ["fraction text", "7.0", 3],
    ["a fraction", 7.9, 7],
    ["null", null, 3],
    ["blank text", "", 3],
    ["text", "abc", 3],
    ["a list", [], 3],
    ["an object", {}, 3],
    ["true", true, 3],
    ["false", false, 3],
    ["infinity", Number.POSITIVE_INFINITY, 3],
    ["not a number", Number.NaN, 3],
    ["a huge number", 1e30, 3],
  ];
  it.each(FORMS)("%s", (_name, form, value) => {
    expect(read({ max_per_chat: form }).max_per_chat).toBe(value);
  });

  it("an absent key takes its default and the other keys are read on their own", () => {
    const r = read({ max_per_user: 9, wake_concurrency: "x" });
    expect(r).toEqual({ ...DEFAUTS_JOBS, max_per_user: 9 });
  });
});

describe("the jobs section itself", () => {
  const SECTIONS: [string, unknown][] = [
    ["absent", undefined],
    ["null", null],
    ["a list", [1]],
    ["text", "x"],
    ["a number", 5],
    ["an empty object", {}],
  ];
  it.each(SECTIONS)("%s gives the defaults", (_name, section) => {
    expect(read(section)).toEqual(DEFAUTS_JOBS);
  });
});
