// SPDX-License-Identifier: MIT
/** apps/frontend/test/http/server-clock.test.ts — écart d'horloge entre le serveur et le navigateur : lu dans l'en-tête Date, appliqué aux durées des tâches de fond et à l'âge des notifications. */
import type { ResumeJob } from "@elpis/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { notifTimeAgo } from "../../src/app/root/notifications";
import { SessionManager } from "../../src/features/auth/session";
import { jobDuration } from "../../src/features/chat/jobs/format";
import { HttpClient } from "../../src/platform/http/client";
import { serverNowSeconds, noteServerTime, resetServerTime } from "../../src/platform/clock";

const T0 = Date.parse("2026-10-24T17:00:00Z");

afterEach(() => {
  resetServerTime();
  vi.useRealTimers();
});

describe("heure du serveur", () => {
  it("un poste en avance de 3 min : l'écart est retenu, une tâche qui démarre affiche 0 s", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 180_000);
    noteServerTime(new Date(T0).toUTCString());
    expect(Math.round(serverNowSeconds())).toBe(T0 / 1000);
    const job = { started_at: T0 / 1000, ended_at: null } as unknown as ResumeJob;
    expect(jobDuration(job, serverNowSeconds())).toBe("0 s");
    expect(notifTimeAgo(T0 / 1000)).toBe("à l'instant");
  });

  it("un écart d'une seconde (précision de l'en-tête) est ignoré", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 900);
    noteServerTime(new Date(T0).toUTCString());
    expect(serverNowSeconds()).toBe((T0 + 900) / 1000);
  });

  it("en-tête absent ou illisible : rien ne change", () => {
    noteServerTime(null);
    noteServerTime("pas une date");
    const avant = Date.now() / 1000;
    expect(Math.abs(serverNowSeconds() - avant)).toBeLessThan(1);
  });

  it("le client HTTP lit l'en-tête Date de chaque réponse", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 - 240_000);
    const fauxFetch = () =>
      Promise.resolve(new Response(null, { status: 204, headers: { date: new Date(T0).toUTCString() } }));
    const http = new HttpClient(new SessionManager(), fauxFetch);
    await http.request("/api/health");
    expect(Math.round(serverNowSeconds())).toBe(T0 / 1000);
  });
});
