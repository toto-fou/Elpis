// SPDX-License-Identifier: MIT
/** packages/navigateur/test/silent-failures.test.ts — failures that used to vanish are traced without secrets and keep their fail-closed result. */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal, journalStderr } from "@elpis/commun";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { origineExacte } from "../src/ax";
import { corpsJson, refusSessionDAutrui } from "../src/client";
import { jetonDuBac } from "../src/mode";
import { extractPwScreenshotUrl, extractPwVisionCapture } from "../src/session";
import { warnNameOnly } from "../src/trace";

let tmp = "";
let warnings: string[] = [];

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "elpis-nav-silent-"));
  warnings = [];
  brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warnings.push(a.join(" ")) }));
});

afterEach(() => {
  brancherJournal(null);
  rmSync(tmp, { recursive: true, force: true });
});

describe("warnNameOnly", () => {
  it("logs the error class and never its message", () => {
    warnNameOnly("[test] name-only", new TypeError("cookie=SECRET123 https://u:p@host/"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("[test] name-only");
    expect(warnings[0]).toContain("Error");
    expect(warnings[0]).not.toContain("SECRET123");
    expect(warnings[0]).not.toContain("u:p");
  });
});

describe("relay token file", () => {
  it("a missing token is an empty string without noise; an unreadable one warns without the path content", () => {
    expect(jetonDuBac(path.join(tmp, "absent.token"))).toBe("");
    expect(warnings).toEqual([]);
    mkdirSync(path.join(tmp, "dir.token"));
    expect(jetonDuBac(path.join(tmp, "dir.token"))).toBe("");
    expect(warnings).toHaveLength(1);
  });
});

describe("response and url parsing", () => {
  it("a body that is not JSON gives {} and a warning that omits the body", () => {
    expect(corpsJson("{secret-body")).toEqual({});
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain("secret-body");
  });

  it("an invalid url has no origin; a valid one keeps it", () => {
    expect(origineExacte("not a url")).toBe("");
    expect(origineExacte("https://example.com/a?b=1")).toBe("https://example.com");
  });

  it("a tool result that is not JSON yields no capture and a warning without its content", () => {
    const args = { action: "inspect", session_id: "abcdef012345" };
    expect(extractPwScreenshotUrl("pw_session", args, "{broken-secret")).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(extractPwVisionCapture("pw_page", args, '{"vision_screenshot" broken-secret')).toBeNull();
    expect(warnings.join("\n")).not.toContain("broken-secret");
  });
});

describe("session ownership", () => {
  it("an unknown session is still refused when the owner lookup fails", async () => {
    const refus = await refusSessionDAutrui("sid-unknown", "alice");
    expect(refus).not.toBeNull();
  });
});
