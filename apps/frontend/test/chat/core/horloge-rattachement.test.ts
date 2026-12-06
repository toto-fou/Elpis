// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/horloge-rattachement.test.ts — rattachement à un run en cours : chrono repris au début du run (horloge du serveur ramenée à celle du client), événements rejoués à leur heure d'émission, direct à l'heure du client. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerEtatChat, creerEtatFlux, instantFlux } from "../../../src/features/chat/core/etat";
import type { CoeurChat, LiensChat, StatutGeneration } from "../../../src/features/chat/core/liens";
import { creerRuns } from "../../../src/features/chat/core/runs";
import type { MessageChat, RefsRacineChat } from "../../../src/features/chat/core/types";
import { clientSurFetch } from "../../aides";

const ligne = (o: Record<string, unknown>): string => JSON.stringify(o) + "\n";
const MAINTENANT = 5_000_000_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MAINTENANT);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Runs montés sur un flux NDJSON ; `vus` : type et instant de chaque événement appliqué. */
function monter(flux: string) {
  const r = {
    user: ref({ username: "alice" }),
    messages: ref<MessageChat[]>([{ role: "user", content: "Q" }]),
    currentChatId: ref<string | null>("c1"),
    isStreaming: ref(false),
    isUserScrolling: ref(false),
  } as unknown as RefsRacineChat;
  const f = creerEtatFlux();
  const vus: [string, number][] = [];
  const l = new Proxy({} as LiensChat, {
    get: (_c, k: string) => {
      if (k === "handleStreamEvent")
        return (evt: { type: string }) => (vus.push([evt.type, instantFlux(f)]), Promise.resolve());
      if (k === "seedLiveCtx") return () => void (f.genStartMs = Date.now());
      if (k === "loadChat") return () => Promise.resolve();
      return () => undefined;
    },
  });
  const ctx = {
    http: clientSurFetch(() => new Response("{}")),
    showToast: () => undefined,
  } as unknown as CoeurChat["ctx"];
  const c = { r, ctx, e: creerEtatChat(), f, md: null, l } as unknown as CoeurChat;
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(flux)));
  return { runs: creerRuns(c, { generation: 1 } as never), f, vus };
}

const STATUT: StatutGeneration = {
  generation_running: true,
  resumable: true,
  run_id: "r1",
  base_count: 1,
  is_continue: false,
  user_message: "Q",
};

describe("horloge d'un run rattaché", () => {
  it("chrono repris au début du run ; rejeu à l'heure d'émission, direct à l'heure du client", async () => {
    // Horloge du serveur en avance d'une heure sur celle du client : seul l'écart compte.
    const serveur = MAINTENANT / 1000 + 3600;
    const flux =
      ligne({ type: "thinking_token", text: "je lis", _s: 2, _t: (serveur - 60) * 1000 }) +
      ligne({ type: "content_token", text: "Voici", _s: 3, _t: (serveur - 12) * 1000 }) +
      ligne({ type: "replay_done" }) +
      ligne({ type: "content_token", text: " la suite", _s: 4, _t: (serveur - 1) * 1000 }) +
      ligne({ type: "run_end", status: "done", _s: 5 });
    const b = monter(flux);
    expect(await b.runs.attachRun("c1", { ...STATUT, started_at: serveur - 90, server_now: serveur })).toBe(
      true,
    );
    expect(b.f.genStartMs).toBe(MAINTENANT - 90_000);
    expect(b.vus).toEqual([
      ["thinking_token", MAINTENANT - 60_000],
      ["content_token", MAINTENANT - 12_000],
      ["content_token", MAINTENANT],
    ]);
    expect(b.f.instantRejoue).toBeNull();
  });

  it("serveur sans heure (ancienne version) : chrono et événements à l'heure du client", async () => {
    const flux =
      ligne({ type: "content_token", text: "Voici", _s: 2, _t: 1000 }) +
      ligne({ type: "replay_done" }) +
      ligne({ type: "run_end", status: "done", _s: 3 });
    const b = monter(flux);
    expect(await b.runs.attachRun("c1", { ...STATUT, started_at: 1 })).toBe(true);
    expect(b.f.genStartMs).toBe(MAINTENANT);
    expect(b.vus).toEqual([["content_token", MAINTENANT]]);
  });
});
