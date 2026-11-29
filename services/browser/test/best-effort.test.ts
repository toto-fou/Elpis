// SPDX-License-Identifier: MIT
// services/browser/test/best-effort.test.ts — expected Playwright failures are narrowed and traced, anything else is warned, never silent.
import { test } from "node:test";
import { errors as playwrightErrors } from "playwright";
import assert from "node:assert/strict";
import {
  bestEffort,
  handleExpected,
  ignoreErrno,
  isErrno,
  isExpectedBrowserError,
  isTransientPageError,
  noteFailure,
  tolerated,
  transient,
} from "../src/best-effort.ts";

function named(name: string, message: string): Error {
  const e = new Error(message);
  e.name = name;
  return e;
}

// Captures console.warn/debug for the duration of fn.
async function capture(fn: () => Promise<void> | void): Promise<{ warn: string[]; debug: string[] }> {
  const warn: string[] = [];
  const debug: string[] = [];
  const w = console.warn;
  const d = console.debug;
  console.warn = (...a: unknown[]) => void warn.push(a.join(" "));
  console.debug = (...a: unknown[]) => void debug.push(a.join(" "));
  const before = process.env.ELPIS_BROWSER_DEBUG;
  process.env.ELPIS_BROWSER_DEBUG = "1";
  try {
    await fn();
  } finally {
    console.warn = w;
    console.debug = d;
    if (before === undefined) delete process.env.ELPIS_BROWSER_DEBUG;
    else process.env.ELPIS_BROWSER_DEBUG = before;
  }
  return { warn, debug };
}

test("isExpectedBrowserError: timeout, closed target, destroyed context, aborted navigation are expected; anything else is not", () => {
  assert.equal(isExpectedBrowserError(named("TimeoutError", "Timeout 3000ms exceeded")), true);
  // The client TargetClosedError of Playwright 1.65 keeps the name "Error": only its default message identifies it.
  assert.equal(isExpectedBrowserError(new Error("Target page, context or browser has been closed")), true);
  assert.equal(isExpectedBrowserError(new Error("Page crashed")), true);
  assert.equal(isExpectedBrowserError(new Error("Frame has been detached.")), true);
  assert.equal(isExpectedBrowserError(new Error("Element is not attached to the DOM")), true);
  assert.equal(isExpectedBrowserError(new playwrightErrors.TimeoutError("Timeout 1ms exceeded")), true);
  assert.equal(isExpectedBrowserError(named("TargetClosedError", "no such message")), false);
  assert.equal(isExpectedBrowserError(new Error("Target page, context or browser has been closed")), true);
  assert.equal(
    isExpectedBrowserError(
      new Error("Execution context was destroyed, most likely because of a navigation."),
    ),
    true,
  );
  assert.equal(isExpectedBrowserError(new Error("Frame was detached")), true);
  assert.equal(isExpectedBrowserError(new TypeError("x is not a function")), false);
  assert.equal(isExpectedBrowserError("Timeout"), false);
  assert.equal(isExpectedBrowserError(null), false);
});

test("tolerated: expected failure gives the fallback and a debug trace, unexpected gives the fallback and a warning; the message (page content, URLs) is never logged", async () => {
  const out = await capture(async () => {
    const a = await Promise.reject(
      named("TimeoutError", "locator('#secret-field') https://x.test/?token=abc"),
    ).catch(tolerated("t.expected", 7));
    assert.equal(a, 7);
    const b = await Promise.reject(new TypeError("boom https://x.test/?token=abc")).catch(
      tolerated("t.unexpected", "fb"),
    );
    assert.equal(b, "fb");
  });
  assert.deepEqual(out.debug, ["[browser] t.expected: TimeoutError (expected)"]);
  assert.deepEqual(out.warn, ["[browser] t.unexpected: unexpected TypeError: boom <url>"]);
});

test("bestEffort: the value on success, undefined plus a trace on failure, sync and async", async () => {
  const out = await capture(async () => {
    assert.equal(await bestEffort("b.ok", () => Promise.resolve(3)), 3);
    assert.equal(await bestEffort("b.async", () => Promise.reject(new RangeError("no"))), undefined);
    assert.equal(
      bestEffort("b.sync", () => {
        throw new Error("Target page, context or browser has been closed");
      }),
      undefined,
    );
  });
  assert.equal(out.warn.length, 1);
  assert.match(out.warn[0]!, /b\.async: unexpected RangeError: no$/u);
  assert.deepEqual(out.debug, ["[browser] b.sync: Error (expected)"]);
});

test("tolerated: the same unexpected failure is warned once per minute", async () => {
  const out = await capture(async () => {
    for (let i = 0; i < 3; i++) await Promise.reject(new RangeError("n")).catch(tolerated("t.throttle"));
  });
  assert.equal(out.warn.length, 1);
});

test("handleExpected: an expected failure is traced and swallowed, anything else is rethrown as is", async () => {
  const boom = new TypeError("not expected");
  const out = await capture(() => {
    handleExpected("h.expected", named("TimeoutError", "Timeout 5000ms exceeded"));
    assert.throws(
      () => handleExpected("h.unexpected", boom),
      (e) => e === boom,
    );
  });
  assert.deepEqual(out.debug, ["[browser] h.expected: TimeoutError (expected)"]);
  assert.deepEqual(out.warn, []);
});

test("noteFailure: expected failures at debug, others as a throttled warning, never a throw", async () => {
  const out = await capture(() => {
    noteFailure("n.expected", new Error("Frame was detached"));
    noteFailure("n.unexpected", new RangeError("x"));
    noteFailure("n.unexpected", new RangeError("x"));
  });
  assert.deepEqual(out.debug, ["[browser] n.expected: Error (expected)"]);
  assert.deepEqual(out.warn, ["[browser] n.unexpected: unexpected RangeError: x"]);
});

test("ignoreErrno: only the named errno codes are expected, any other failure is warned", async () => {
  const gone = Object.assign(new Error("ENOENT: no such file, unlink '/secret/path'"), { code: "ENOENT" });
  const denied = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
  const out = await capture(() => {
    ignoreErrno("f.gone", gone, "ENOENT");
    ignoreErrno("f.denied", denied, "ENOENT");
    ignoreErrno("f.plain", new Error("no code"), "ENOENT");
  });
  assert.deepEqual(out.debug, ["[browser] f.gone: Error (expected)"]);
  assert.deepEqual(out.warn, [
    "[browser] f.denied: unexpected Error: EACCES: permission denied",
    "[browser] f.plain: unexpected Error: no code",
  ]);
});

test("isErrno: matches on the code of any object, including errors thrown from another vm realm", () => {
  assert.equal(isErrno(Object.assign(new Error("x"), { code: "ENOENT" }), "ENOENT"), true);
  assert.equal(isErrno({ code: "ENOENT" }, "ENOENT"), true);
  assert.equal(isErrno(Object.assign(new Error("x"), { code: "EACCES" }), "ENOENT"), false);
  assert.equal(isErrno(null, "ENOENT"), false);
  assert.equal(isErrno("ENOENT", "ENOENT"), false);
});

test("warnings carry a sanitized detail (no URL, no quoted text, at most 80 characters) and throttle per detail", async () => {
  const out = await capture(async () => {
    for (const q of ["a", "b"]) {
      const e = new Error(
        `bad locator '#${q}' at https://x.test/p?token=abc "secret value" ${"y".repeat(120)}`,
      );
      await Promise.reject(e).catch(tolerated("d.detail"));
      await Promise.reject(e).catch(tolerated("d.detail"));
    }
    await Promise.reject(new Error("different\nsecond line")).catch(tolerated("d.other"));
  });
  assert.equal(out.warn.length, 2);
  assert.match(
    out.warn[0]!,
    /^\[browser\] d\.detail: unexpected Error: bad locator <text> at <url> <text> y+…$/u,
  );
  assert.ok(!out.warn.join().includes("token") && !out.warn.join().includes("secret"));
  assert.equal(out.warn[1], "[browser] d.other: unexpected Error: different");
});

test("transient: a poll retries on a timeout or a page change, but a closed target or any other error reaches the caller", async () => {
  const out = await capture(async () => {
    const a = await Promise.reject(named("TimeoutError", "Timeout 500ms exceeded")).catch(
      transient("p.count", 0),
    );
    assert.equal(a, 0);
    const b = await Promise.reject(
      new Error("Execution context was destroyed, most likely because of a navigation."),
    ).catch(transient("p.count", 0));
    assert.equal(b, 0);
    await assert.rejects(
      Promise.reject(new Error("Target page, context or browser has been closed")).catch(
        transient("p.count", 0),
      ),
      /has been closed/u,
    );
    await assert.rejects(Promise.reject(new TypeError("bad")).catch(transient("p.count", 0)), TypeError);
  });
  assert.equal(out.debug.length, 2);
  assert.equal(isTransientPageError(new Error("Page crashed")), false);
});
