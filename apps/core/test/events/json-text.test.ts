// SPDX-License-Identifier: MIT
/** apps/core/test/events/json-text.test.ts — JSON text of the event bus (browser stream, relay to admin, admin → main publication), compared on parsed values; the shared log line keeps the separators the rsyslog example matches. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { publierVersMain } from "../../src/events/canal";
import { ligneJournal } from "../../src/events/journal-commun";
import { SystemEvents } from "../../src/events/systeme";
import type { Message } from "../../src/events/systeme";

const MESSAGE: Message = {
  type: "notification",
  data: {
    user_id: 1,
    kind: "routine_ok",
    title: "Routine « été » terminée",
    ratio: 0.5,
    created_at: 1_700_000_000,
  },
};

describe("event bus text", () => {
  it("a stream frame and the relayed text are the message as JSON", async () => {
    const bus = new SystemEvents();
    const relayed: string[] = [];
    bus.surDiffusion((_m, text) => void relayed.push(text));
    const ctl = new AbortController();
    const stream = bus.listen({ userId: 1, signal: ctl.signal });
    const first = stream.next();
    bus.broadcast(MESSAGE);
    const frame = (await first).value as string;
    ctl.abort();
    expect(JSON.parse(frame)).toEqual(MESSAGE);
    expect(relayed.map((t) => JSON.parse(t) as unknown)).toEqual([MESSAGE]);
    const compact =
      '{"type":"notification","data":{"user_id":1,"kind":"routine_ok","title":"Routine « été » terminée","ratio":0.5,"created_at":1700000000}}';
    expect([frame, relayed[0]]).toEqual([compact, compact]);
  });

  it("with no stream open, the relayed text is still the compact JSON of the message", () => {
    const bus = new SystemEvents();
    const relayed: string[] = [];
    bus.surDiffusion((_m, text) => void relayed.push(text));
    bus.broadcast({ type: "restart", message: "été", n: [1.5, null] });
    expect(relayed).toEqual(['{"type":"restart","message":"été","n":[1.5,null]}']);
  });

  it("the admin → main publication body is the event as JSON", async () => {
    const bodies: string[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const event = { type: "restart", message: "Bascule de base — été", started_at: 1_700_000_000.25 };
    expect(
      await publierVersMain(event, { url: "http://127.0.0.1:1", jeton: () => "t", fetch: fakeFetch }),
    ).toBe(true);
    expect(bodies.map((b) => JSON.parse(b) as unknown)).toEqual([event]);
    expect(bodies[0]).toBe('{"type":"restart","message":"Bascule de base — été","started_at":1700000000.25}');
  });
});

describe("shared log line", () => {
  it('keeps `"logger": "http"` and `"category": "http"`, the byte patterns the rsyslog example forwards', () => {
    const line = ligneJournal(
      { level: "INFO", category: "http", message: "GET /api/x 200 — été", logger: "http" },
      "main",
    );
    expect(line.endsWith("\n")).toBe(true);
    expect(line).toContain('"logger": "http"');
    expect(line).toContain('"category": "http"');
    expect(line).toContain("été");
    const example = readFileSync(
      new URL("../../../../deploy/rsyslog/60-elpis.conf.example", import.meta.url),
      "utf8",
    );
    expect(example).toContain('$msg contains "\\"logger\\": \\"http\\""');
    expect(example).toContain('$msg contains "\\"category\\": \\"http\\""');
  });
});
