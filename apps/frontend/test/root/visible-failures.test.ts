// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/visible-failures.test.ts — app root failures that reach the user (notifications, tab restore) and traces of the shared JSON readers. */
import { ref } from "vue";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerNotifications } from "../../src/app/root/notifications";
import { cleSession, creerSessionOnglet } from "../../src/app/root/session-onglet";
import { journal } from "../../src/platform/journal";
import { faireClient, json } from "../aides";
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

describe("journal.warnThrottled", () => {
  it("warns once per cause per minute", () => {
    vi.useFakeTimers();
    journal.warnThrottled("c1", "first");
    journal.warnThrottled("c1", "again");
    journal.warnThrottled("c2", "other cause");
    expect(warn).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(61_000);
    journal.warnThrottled("c1", "later");
    expect(warn).toHaveBeenCalledTimes(3);
  });
});

describe("notifications", () => {
  function monter(reponses: Parameters<typeof faireClient>[0], routineOpen?: () => Promise<unknown>) {
    const toasts: string[] = [];
    const n = creerNotifications({
      http: faireClient(reponses).http,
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
    ["a network loss", { "/api/notifications": new TypeError("down") }],
    ["a server error", { "/api/notifications": json({}, 500) }],
    ["an unexpected body", { "/api/notifications": json({ items: "x" }) }],
  ])("shows a message when « see more » gets %s", async (_nom, reponses) => {
    const { n, toasts } = monter(reponses);
    await n.loadMoreNotifs();
    expect(toasts).toEqual([
      expect.stringContaining("Les notifications suivantes n'ont pas pu être chargées"),
    ]);
    expect(toasts[0]).toContain("demandez à votre administrateur");
    expect(n.notifications.value).toHaveLength(1);
  });

  it("shows a message when a notification link cannot be opened", async () => {
    const { n, toasts } = monter({}, () => Promise.reject(new Error("boom")));
    await n.openNotifItem({ id: 9, read_at: 1, ref_type: "routine", ref_id: 3 } as never);
    expect(toasts).toEqual([expect.stringContaining("Cette notification n'a pas pu être ouverte")]);
  });

  it("flags the list in error when the first page gets no response", async () => {
    const { n } = monter({ "/api/notifications": new TypeError("down") });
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
      http: faireClient({}).http,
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

describe("tab session restore, failure after a partial restore", () => {
  it("purges the snapshot so the message does not come back at every reload", () => {
    const toasts: string[] = [];
    const dep = {
      user: ref({ id: 7 }),
      messages: ref([]),
      currentChatId: ref<string | null>(null),
      http: faireClient({}).http,
      showToast: (m: string) => void toasts.push(m),
      chat: () => null,
    };
    const s = creerSessionOnglet(dep as never);
    const cle = cleSession({ id: 7 });
    // A null message makes the rebuild throw after the chat id was already restored.
    sessionStorage.setItem(cle, JSON.stringify({ chatId: "c9", messages: [null], savedAt: Date.now() }));
    s.restaurerSession();
    expect(dep.currentChatId.value).toBe("c9");
    expect(toasts).toHaveLength(1);
    expect(sessionStorage.getItem(cle)).toBeNull();
    s.restaurerSession();
    expect(toasts).toHaveLength(1);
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

  it("keys the throttle on the route pattern, not on each identifier", async () => {
    for (const id of ["11", "22", "33"]) {
      const res = withUrl(new Response("{}", { status: 500 }), `http://h/api/chats/${id}/x`);
      await lireSchema(res, schema);
    }
    expect(warn).toHaveBeenCalledTimes(1);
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

describe("notifications read through the typed client", () => {
  const ITEM = {
    id: 3,
    kind: "chat_done",
    title: "T",
    body: "",
    ref_type: "",
    ref_id: null,
    read_at: null,
    created_at: 1,
  };
  function monter(reponses: Parameters<typeof faireClient>[0]) {
    const toasts: string[] = [];
    const n = creerNotifications({
      http: faireClient(reponses).http,
      user: ref({ id: 1 }),
      showToast: (m: string) => void toasts.push(m),
      announce: () => undefined,
      goToAdmin: () => undefined,
      openChatById: () => undefined,
      routines: () => null,
    } as unknown as Parameters<typeof creerNotifications>[0]);
    return { n, toasts };
  }

  it("the first page fills the list and the counter", async () => {
    const { n } = monter({ "/api/notifications": json({ items: [ITEM], unread: 1 }) });
    await n.loadNotifications();
    expect(n.notifications.value.map((x) => x.id)).toEqual([3]);
    expect(n.notifUnread.value).toBe(1);
    expect(n.notifError.value).toBe(false);
  });

  it("an ended session adds no « see more » message (the guard announces it)", async () => {
    const { n, toasts } = monter({ "/api/notifications": json({ detail: "x" }, 401) });
    n.notifications.value = [{ id: 5 } as never];
    await n.loadMoreNotifs();
    expect(toasts).toEqual([]);
  });

  it("marking one read takes the counter from the answer", async () => {
    const { n } = monter({ "/api/notifications/3/read": json({ ok: true, unread: 4 }) });
    n.notifications.value = [{ ...ITEM }];
    await n.markNotifRead(3);
    expect(n.notifUnread.value).toBe(4);
    expect(n.notifications.value[0]?.read_at).not.toBeNull();
  });
});
