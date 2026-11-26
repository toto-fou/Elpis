// SPDX-License-Identifier: MIT
/** frontend/test/root/visible-failures.test.ts — app root failures that reach the user (notifications, tab restore) and traces of the shared JSON readers. */
import { ref } from "vue";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerNotifications } from "../../src/app/root/notifications";
import { cleSession, creerSessionOnglet } from "../../src/app/root/session-onglet";
import { journal } from "../../src/platform/journal";
import { corpsJson, lireSchema } from "../../src/utils/lecture-json";

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  sessionStorage.clear();
});

function withUrl(res: Response, url: string): Response {
  Object.defineProperty(res, "url", { value: url });
  return res;
}

describe("journal.avertirLimite", () => {
  it("warns once per cause per minute", () => {
    vi.useFakeTimers();
    journal.avertirLimite("c1", "first");
    journal.avertirLimite("c1", "again");
    journal.avertirLimite("c2", "other cause");
    expect(warn).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(61_000);
    journal.avertirLimite("c1", "later");
    expect(warn).toHaveBeenCalledTimes(3);
  });
});

describe("notifications", () => {
  function monter(fetchAuth: () => Promise<Response | null>, routineOpen?: () => Promise<unknown>) {
    const toasts: string[] = [];
    const n = creerNotifications({
      fetchAuth,
      user: ref({ id: 1 }),
      showToast: (m: string) => void toasts.push(m),
      announce: () => undefined,
      goToAdmin: () => undefined,
      openChatById: () => undefined,
      routines: () =>
        routineOpen
          ? { openRoutinesPage: routineOpen, viewRoutine: () => undefined, routines: ref([]) }
          : null,
    } as unknown as Parameters<typeof creerNotifications>[0]);
    n.notifications.value = [{ id: 5 } as never];
    return { n, toasts };
  }

  it.each([
    ["no response", async () => null],
    ["a server error", async () => new Response("{}", { status: 500 })],
  ])("shows a message when « see more » gets %s", async (_nom, fetchAuth) => {
    const { n, toasts } = monter(fetchAuth);
    await n.loadMoreNotifs();
    expect(toasts).toEqual([
      expect.stringContaining("Les notifications suivantes n'ont pas pu être chargées"),
    ]);
    expect(toasts[0]).toContain("demandez à votre administrateur");
    expect(n.notifications.value).toHaveLength(1);
  });

  it("shows a message when a notification link cannot be opened", async () => {
    const { n, toasts } = monter(
      async () => new Response("{}"),
      () => Promise.reject(new Error("boom")),
    );
    await n.openNotifItem({ id: 9, read_at: 1, ref_type: "routine", ref_id: 3 } as never);
    expect(toasts).toEqual([expect.stringContaining("Cette notification n'a pas pu être ouverte")]);
  });

  it("flags the list in error when the first page gets no response", async () => {
    const { n } = monter(async () => null);
    await n.loadNotifications();
    expect(n.notifError.value).toBe(true);
  });
});

describe("tab session restore", () => {
  it("shows a message when the saved snapshot is unreadable", () => {
    const toasts: string[] = [];
    const dep = {
      user: ref({ id: 7 }),
      messages: ref([{ role: "user", content: "Q" }]),
      currentChatId: ref<string | null>(null),
      fetchAuth: async () => null,
      showToast: (m: string) => void toasts.push(m),
      chat: () => null,
    };
    const s = creerSessionOnglet(dep as never);
    sessionStorage.setItem(cleSession({ id: 7 }), "{not json");
    dep.messages.value = [];
    s.restaurerSession();
    expect(toasts).toEqual([expect.stringContaining("n'a pas pu être restaurée")]);
    expect(warn).toHaveBeenCalled();
  });
});

describe("shared JSON readers", () => {
  const schema = z.object({ ok: z.boolean() });

  it("corpsJson traces an unreadable body with the URL path only", async () => {
    const res = withUrl(new Response("<html>", { status: 200 }), "http://h/api/x?token=secret#frag");
    expect(await corpsJson(res)).toBeNull();
    const msg = String(warn.mock.calls[0]?.[0]);
    expect(msg).toContain("http://h/api/x");
    expect(msg).not.toContain("secret");
  });

  it("lireSchema traces a refusal and a schema mismatch, and keeps the success path", async () => {
    const refus = withUrl(new Response("{}", { status: 500 }), "http://h/api/a?q=1");
    expect(await lireSchema(refus, schema)).toBeNull();
    expect(String(warn.mock.calls[0]?.[0])).toContain("/api/a answered HTTP 500");
    const faux = withUrl(new Response('{"ok":"x"}'), "http://h/api/b?q=1");
    expect(await lireSchema(faux, schema)).toBeNull();
    expect(String(warn.mock.calls[1]?.[0])).toContain(
      "/api/b response does not match its schema (ok:invalid_type)",
    );
    expect(await lireSchema(new Response('{"ok":true}'), schema)).toEqual({ ok: true });
    expect(await lireSchema(null, schema)).toBeNull();
  });
});
