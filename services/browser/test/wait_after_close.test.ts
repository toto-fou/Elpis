// SPDX-License-Identifier: MIT
// services/browser/test/wait_after_close.test.ts — a requested wait_after that fails is an explicit error, and closing a session never rejects.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { errors } from "playwright";
import { createContext } from "../src/context.ts";
import type { Session } from "../src/context.ts";
import { postActionWait, WaitAfterError } from "../src/gestures.ts";
import { makeLock } from "../src/session_lock.ts";
import { closeSession } from "../src/sessions.ts";

test("postActionWait: a wait_after selector that never shows up fails with the action reported as performed", async () => {
  const page = {
    waitForSelector: async () => {
      throw new errors.TimeoutError("page.waitForSelector: Timeout 12000ms exceeded.");
    },
  } as unknown as Page;
  await assert.rejects(postActionWait(page, "selector:#done"), (e: unknown) => {
    assert.ok(e instanceof WaitAfterError);
    assert.match(e.message, /selector:#done.*action was performed.*Timeout 12000ms exceeded/u);
    return true;
  });
});

test("postActionWait: a wait_after text that never shows up fails too, a bounded network wait does not", async () => {
  const page = {
    waitForFunction: async () => {
      throw new errors.TimeoutError("Timeout 12000ms exceeded.");
    },
    waitForLoadState: async () => {
      throw new errors.TimeoutError("Timeout 30000ms exceeded.");
    },
    waitForTimeout: async () => {},
  } as unknown as Page;
  await assert.rejects(postActionWait(page, "text:Done"), WaitAfterError);
  await assert.doesNotReject(postActionWait(page, "network"));
});

test("closeSession: a context that fails to close is warned about, never an unhandled rejection", async () => {
  const ctx = createContext(0);
  let closed = false;
  ctx.sessions.set("sid-0002", {
    id: "sid-0002",
    _lock: makeLock(),
    context: {
      close: async () => {
        closed = true;
        throw new RangeError("close exploded");
      },
    },
  } as unknown as Session);
  const log = console.log;
  const warn = console.warn;
  const warns: string[] = [];
  console.log = () => {};
  console.warn = (...a: unknown[]) => void warns.push(a.join(" "));
  try {
    await closeSession(ctx, "sid-0002", "test", { lockHeld: true });
  } finally {
    console.log = log;
    console.warn = warn;
  }
  assert.equal(closed, true);
  assert.equal(ctx.sessions.has("sid-0002"), false);
  assert.deepEqual(warns, ["[browser] sessions.closeSession: unexpected RangeError: close exploded"]);
});
