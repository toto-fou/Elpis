// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/stream-tracker.test.ts — guards of a stream read: session, caller and conversation, unknown or off-contract values, each logged once. */
import { STREAM_EVENT_TYPES } from "@elpis/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

import { StreamTracker } from "../../src/features/chat/stream-tracker";
import { log } from "../../src/platform/log";

const final = (chat: string) => ({
  type: "final",
  assistant: "Fin.",
  chat_id: chat,
  run_ids: ["r1"],
  metrics: null,
  persisted: true,
});
const run = (chat: string) => ({
  type: "run_started",
  run_id: "r",
  chat_id: chat,
  engine_key: "",
  model: "",
  is_continue: false,
  base_count: 0,
  user_message: "",
});
const token = { type: "content_token", text: "x" };

const tracker = (chatId: string | null, generation = 1): StreamTracker =>
  new StreamTracker({ chatId, generation: 1, currentGeneration: () => generation });

let warn: MockInstance<typeof log.warn>;
beforeEach(() => {
  warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

describe("StreamTracker", () => {
  it("un événement d'une génération de session révolue n'est pas remis à la vue", () => {
    const s = tracker("c1", 2);
    for (const e of [token, { type: "ping" }, final("c1")]) expect(s.receive(e)).toBeNull();
  });

  it("un `final` ou `run_started` d'un autre chat est refusé", () => {
    const s = tracker("c1");
    expect([s.receive(final("c2")), s.receive(run("c2"))]).toEqual([null, null]);
    expect([s.receive(final("c1")), s.receive(run("c1"))]).toEqual([final("c1"), run("c1")]);
  });

  it.each([final, run])(
    "chat neuf : le chat du premier `final` ou `run_started` est adopté (%o)",
    (first) => {
      const s = tracker(null);
      expect(s.receive(first("c9"))).toEqual(first("c9"));
      expect([s.receive(final("c2")), s.receive(final("c9"))]).toEqual([null, final("c9")]);
    },
  );

  it("inconnu, illisible ou hors contrat : refusé, signalé une seule fois", () => {
    const s = tracker(null);
    const bad = [{ type: "chat_id", chat_id: "x" }, { pas: "de type" }, 42, { type: "mode", phase: 3 }];
    for (const v of [...bad, ...bad, { type: "final", content: "faux serveur" }])
      expect(s.receive(v)).toBeNull();
    expect(warn.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ["[stream] unknown event, ignored:", "chat_id"],
      ["[stream] unreadable event, ignored:", "type field missing"],
      ["[stream] unreadable event, ignored:", "value is not an object"],
      ["[stream] event outside the contract:", "mode"],
      ["[stream] event outside the contract:", "final"],
    ]);
  });

  it("chaque type du registre est traité sans lever", () => {
    const s = tracker(null);
    for (const type of STREAM_EVENT_TYPES) expect(() => s.receive({ type })).not.toThrow();
  });

  it("garde de l'appelant et de session, relues à chaque valeur", () => {
    let gen = 5;
    let actif = true;
    const s = new StreamTracker({
      chatId: "c1",
      generation: 5,
      currentGeneration: () => gen,
      active: () => actif,
    });
    expect(s.receive(token)).toEqual(token);
    actif = false;
    expect(s.receive(token)).toBeNull();
    actif = true;
    gen = 6;
    expect(s.receive(token)).toBeNull();
    gen = 5;
    expect(s.receive(token)).toEqual(token);
  });
});
