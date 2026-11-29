// SPDX-License-Identifier: MIT
// services/browser/test/route_stop.test.ts — /stop answers JSON and always closes the session, whatever its video, trace or tabs do; the login network guard blocks when the destination check fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import type { Application } from "express";
import type { Route } from "playwright";
import { creerContexte } from "../src/contexte.ts";
import type { ServiceContext, Session } from "../src/contexte.ts";
import { gardeReseau } from "../src/routes/connexion.ts";
import type { EtatGarde } from "../src/routes/connexion.ts";
import { registerMiscRoutes } from "../src/routes/divers.ts";
import { makeLock } from "../src/session_lock.ts";

interface Fake {
  closed: boolean;
  session: Session;
}

// A session whose browser objects are stubs; `video` and `tracing` are the parts a test makes fail.
function fakeSession(opts: { video?: () => unknown; traceStop?: () => Promise<void> }): Fake {
  const fake = { closed: false } as Fake;
  const page = {
    evaluate: async () => true,
    isClosed: () => false,
    url: () => "about:blank",
    video: opts.video ?? (() => null),
  };
  fake.session = {
    owner: "tester",
    group: "tester",
    page,
    tabs: [page],
    context: {
      close: async () => {
        fake.closed = true;
      },
      tracing: { stop: opts.traceStop ?? (async () => {}) },
    },
    traceActive: opts.traceStop !== undefined,
    _lock: makeLock(),
    lastActivity: 0,
  } as unknown as Session;
  return fake;
}

async function withService<T>(
  fake: Fake,
  run: (call: () => Promise<{ status: number; type: string | null; body: string }>) => Promise<T>,
): Promise<T> {
  const ctx: ServiceContext = creerContexte(0);
  ctx.sessions.set("sid-0001", fake.session);
  const app: Application = express();
  app.use(express.json());
  registerMiscRoutes(app, ctx);
  const server = http.createServer(app as unknown as http.RequestListener).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  try {
    return await run(async () => {
      const r = await fetch(`http://127.0.0.1:${port}/stop`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: "sid-0001", owner: "tester" }),
      });
      return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
    });
  } finally {
    server.close();
  }
}

test("/stop: a video that produced no frames does not stop the close; the answer is JSON with the session closed", async () => {
  const fake = fakeSession({
    video: () => ({
      path: async () => {
        throw new Error("Page did not produce any video frames");
      },
    }),
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    await withService(fake, async (call) => {
      const r = await call();
      assert.equal(r.status, 200);
      assert.match(r.type ?? "", /application\/json/u);
      assert.deepEqual(JSON.parse(r.body), { status: "closed" });
    });
  } finally {
    console.warn = warn;
  }
  assert.equal(fake.closed, true);
});

test("/stop: a trace that cannot be written closes the session first, then answers a JSON error", async () => {
  const fake = fakeSession({
    traceStop: async () => {
      throw new Error("Tracing is not started");
    },
  });
  await withService(fake, async (call) => {
    const r = await call();
    assert.equal(r.status, 500);
    assert.match(r.type ?? "", /application\/json/u);
    assert.match((JSON.parse(r.body) as { error: string }).error, /Tracing/u);
  });
  assert.equal(fake.closed, true);
});

test("/stop: a context already closed while stopping the trace is expected: the stop succeeds", async () => {
  const fake = fakeSession({
    traceStop: async () => {
      throw new Error("Target page, context or browser has been closed");
    },
  });
  await withService(fake, async (call) => {
    const r = await call();
    assert.equal(r.status, 200);
  });
  assert.equal(fake.closed, true);
});

test("gardeReseau: when the destination check fails, a request carrying the secret is aborted, never let through", async () => {
  const calls: string[] = [];
  const route = {
    request: () => ({
      url: () => "https://app.test/login",
      method: () => "POST",
      headers: () => ({}),
      postData: () => "password=S3cretValue",
    }),
    abort: async (reason: string) => void calls.push(`abort:${reason}`),
    fallback: async () => void calls.push("fallback"),
  } as unknown as Route;
  const etat: EtatGarde = { navigue: false, enVol: 0, repondu: 0, bloquees: 0, coupees: 0, saisie: false };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const garde = gardeReseau(["S3cretValue"], "https://app.test", etat, async () => {
      throw new Error("check unavailable");
    });
    await garde(route);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(calls, ["abort:blockedbyclient"]);
  assert.equal(etat.bloquees, 1);
});
