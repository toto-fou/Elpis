// SPDX-License-Identifier: MIT
/** apps/frontend/test/secrets/chat.test.ts — secrets of the chat: boxes of the "/" and "+" menus and crosses of the chips, on an existing chat (PUT of the set, refusals of the server) and on a new one (selection kept, sent with the first turn, reread afterwards); chat loaded; races: one request at a time, chips read before anything is computed, stale chip reread then replayed once, answers for another chat ignored. */
import { describe, expect, it } from "vitest";
import { ref } from "vue";

import { SessionManager } from "../../src/features/auth/session";
import { createSecretsApi } from "../../src/features/secrets/api";
import { createSecretsChat } from "../../src/features/secrets/chat";
import { HttpClient } from "../../src/platform/http/client";
import { json, refus, secret } from "./helpers";

const ACCOUNT = [
  secret(1, { name: "intranet-admin" }),
  secret(2, { name: "proxy-basic", kind: "http-auth", username: "svc" }),
  secret(3, { name: "ax-old", kind: "http-auth", state: "unverified" }),
  secret(4, { name: "gitlab", kind: "git", scope: { host: "gitlab.lan" } }),
] as const;
const [INTRANET, PROXY] = ACCOUNT;

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const idsOf = (init?: RequestInit): number[] => (JSON.parse(String(init?.body)) as { ids: number[] }).ids;

/** Secrets of the chat over a server; `calls` keeps "METHOD url", and the ids of each PUT. */
function mount(
  chat: string | null,
  route?: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const currentChatId = ref<string | null>(chat);
  const toasts: string[] = [];
  const calls: string[] = [];
  const puts: number[][] = [];
  const answer =
    route ??
    ((url: string, init?: RequestInit): Response => {
      if (url === "/api/secrets") return json({ secrets: ACCOUNT });
      if (init?.method !== "PUT") return json({ secrets: [INTRANET] });
      return json({ secrets: ACCOUNT.filter((s) => idsOf(init).includes(s.id)) });
    });
  const fetch = (url: string, init?: RequestInit): Promise<Response> => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (init?.method === "PUT") puts.push(idsOf(init));
    return Promise.resolve(answer(url, init));
  };
  const api = createSecretsApi(new HttpClient(new SessionManager(), fetch));
  const sc = createSecretsChat({ api, currentChatId, toast: (m) => toasts.push(m) });
  const attached = (): string[] => sc.attached.value.map((s) => s.name);
  return { sc, calls, puts, currentChatId, toasts, attached };
}

/** Server of the chat "c1" that applies each PUT at once and gives each answer about the chat by hand. */
function heldServer(initial: number[]) {
  const all = ["a", "b", "c"].map((name, i) => secret(i + 1, { name }));
  const view = (ids: readonly number[]) => all.filter((s) => ids.includes(s.id));
  let stored = initial;
  const waiting: (() => void)[] = [];
  const m = mount("c1", (url, init) => {
    if (url === "/api/secrets") return json({ secrets: all });
    if (init?.method === "PUT") stored = idsOf(init);
    const answer = json({ secrets: view(stored) });
    return new Promise((r) => waiting.push(() => r(answer)));
  });
  /** Gives the waiting answers one by one until none is left. */
  async function giveAll(): Promise<void> {
    for (let i = 0; i < 20; i++) {
      await tick();
      const next = waiting.shift();
      if (!next) return;
      next();
    }
  }
  return { ...m, all, giveAll, stored: () => stored };
}

describe("menu of the secrets", () => {
  it("is null before the first read, then lists the attached and attachable ones by name, without the unverified ones and the other kinds", async () => {
    const { sc, attached } = mount("c1");
    const names = () => sc.menu.value?.map((s) => s.name);
    expect(sc.menu.value).toBeNull();
    await sc.openMenu();
    expect(names()).toEqual(["intranet-admin", "proxy-basic"]);
    await sc.toggle(PROXY);
    expect(names()).toEqual(["intranet-admin", "proxy-basic"]);
    expect(attached()).toEqual(["proxy-basic"]);
  });

  it("rereads the account every 10 s at most; a failed read is reported and gives an empty list", async () => {
    const { sc, calls } = mount("c1");
    await sc.openMenu();
    await sc.openMenu();
    expect(calls).toEqual(["GET /api/secrets"]);
    const broken = mount("c1", () => refus(500, "", "boom"));
    await broken.sc.openMenu();
    expect(broken.toasts).toEqual([
      "La liste des secrets n'a pas pu être chargée. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    ]);
    expect(broken.sc.menu.value).toEqual([]);
  });
});

describe("existing chat", () => {
  it("sends the whole set for each box, and takes the chips from the answer", async () => {
    const { sc, puts, calls, toasts, attached } = mount("c1");
    await sc.toggle(INTRANET);
    await sc.toggle(PROXY);
    expect(calls.at(-1)).toBe("PUT /api/chats/c1/secrets");
    expect(attached()).toEqual(["intranet-admin", "proxy-basic"]);
    await sc.toggle(INTRANET);
    expect(puts).toEqual([[1], [1, 2], [2]]);
    expect(attached()).toEqual(["proxy-basic"]);
    expect(sc.pending()).toBeNull();
    expect(toasts).toEqual([]);
  });

  it("detaches one secret by its cross, or all of them; nothing attached sends nothing", async () => {
    const { sc, puts, attached } = mount("c1");
    await sc.toggle(INTRANET);
    await sc.toggle(PROXY);
    await sc.detach(1);
    expect(puts.at(-1)).toEqual([2]);
    await sc.detachAll();
    expect(puts.at(-1)).toEqual([]);
    expect(attached()).toEqual([]);
    await sc.detachAll();
    expect(puts).toHaveLength(4);
  });

  it("shows the refusal of the server and leaves the chips as they were", async () => {
    const refusing = (answer: () => Response) =>
      mount("c1", (_url, init) => (init?.method === "PUT" ? answer() : json({ secrets: [] })));
    const unverified = refusing(() =>
      refus(
        422,
        "secret_unverified",
        "Secret 'intranet-admin' is unverified: verify it before attaching it.",
      ),
    );
    await unverified.sc.toggle(INTRANET);
    expect(unverified.toasts).toEqual(["intranet-admin : unverified, à vérifier dans Paramètres › Secrets."]);
    expect(unverified.attached()).toEqual([]);
    const gone = refusing(() => refus(404, "", "chat not found"));
    gone.sc.attached.value = [INTRANET];
    await gone.sc.detach(1);
    expect(gone.toasts).toEqual(["chat not found"]);
    expect(gone.attached()).toEqual(["intranet-admin"]);
  });
});

describe("new chat", () => {
  it("keeps the selection without a request, then hands it to the first turn", async () => {
    const { sc, calls, currentChatId, attached } = mount(null);
    await sc.toggle(INTRANET);
    expect(calls).toEqual([]);
    expect(attached()).toEqual(["intranet-admin"]);
    expect(sc.pending()).toEqual([1]);
    currentChatId.value = "n1";
    sc.sent("n1");
    expect(sc.pending()).toBeNull();
    await tick();
    expect(calls).toEqual(["GET /api/chats/n1/secrets"]);
  });

  it("holds ten secrets at most", async () => {
    const { sc, toasts } = mount(null);
    for (let i = 1; i <= 11; i++) await sc.toggle(secret(i, { name: `s${i}` }));
    expect(toasts).toEqual(["10 secrets au plus par conversation."]);
    expect(sc.pending()).toHaveLength(10);
  });

  it("empties the selection for another new chat", async () => {
    const { sc, attached } = mount(null);
    await sc.toggle(INTRANET);
    sc.applyFromChat(null, "");
    expect(attached()).toEqual([]);
    expect(sc.pending()).toBeNull();
  });
});

describe("loaded chat", () => {
  it("rereads the secrets of a chat saved with some; asks nothing for a chat without any", async () => {
    const { sc, calls, currentChatId, attached } = mount("c2");
    sc.applyFromChat([], "c2");
    expect(calls).toEqual([]);
    sc.applyFromChat([1, "x", -2], "c2");
    await tick();
    expect(calls).toEqual(["GET /api/chats/c2/secrets"]);
    expect(attached()).toEqual(["intranet-admin"]);
    currentChatId.value = "c3";
    sc.applyFromChat([1], "c3");
    expect(attached()).toEqual([]);
  });

  it("rereads the chips that could not be read before computing anything; still unreadable, it refuses without a PUT", async () => {
    let readable = false;
    const { sc, puts, toasts } = mount("c1", (_url, init) => {
      if (init?.method === "PUT") return json({ secrets: ACCOUNT.filter((s) => idsOf(init).includes(s.id)) });
      return readable ? json({ secrets: [PROXY] }) : refus(500, "x", "boom");
    });
    sc.applyFromChat([2], "c1");
    await sc.toggle(INTRANET);
    expect(toasts).toEqual(["boom"]);
    expect(puts).toEqual([]);
    readable = true;
    await sc.toggle(INTRANET);
    expect(puts).toEqual([[2, 1]]);
  });
});

describe("races on the attached set", () => {
  it("two quick crosses: one request at a time, the second computed on the answer of the first", async () => {
    const s = heldServer([1, 2, 3]);
    s.sc.attached.value = s.all;
    const both = [s.sc.detach(1), s.sc.detach(2)];
    await tick();
    expect(s.puts).toEqual([[2, 3]]);
    await s.giveAll();
    await Promise.all(both);
    expect(s.puts).toEqual([[2, 3], [3]]);
    expect(s.stored()).toEqual([3]);
    expect(s.attached()).toEqual(["c"]);
  });

  it("a box checked while the chips are read is computed on the chips read: nothing is detached silently", async () => {
    const s = heldServer([1, 2]);
    s.sc.applyFromChat([1, 2], "c1");
    const done = s.sc.toggle(s.all[2]!);
    await tick();
    expect(s.puts).toEqual([]);
    await s.giveAll();
    await done;
    expect(s.puts).toEqual([[1, 2, 3]]);
    expect(s.attached()).toEqual(["a", "b", "c"]);
  });

  it("a box checked for a secret that the chat already had leaves it attached", async () => {
    const s = heldServer([1, 2]);
    s.sc.applyFromChat([1, 2], "c1");
    const done = s.sc.toggle(s.all[1]!);
    await s.giveAll();
    await done;
    expect(s.puts).toEqual([]);
    expect(s.attached()).toEqual(["a", "b"]);
  });

  it("a chip whose secret was deleted elsewhere: the set is reread, then the removal is replayed once", async () => {
    const { sc, calls, toasts, attached } = mount("c1", (_url, init) => {
      if (init?.method !== "PUT") return json({ secrets: [INTRANET] });
      return idsOf(init).includes(2)
        ? refus(404, "secret_unknown", "No secret with id 2.")
        : json({ secrets: [] });
    });
    sc.attached.value = [INTRANET, PROXY];
    await sc.detach(1);
    const url = "/api/chats/c1/secrets";
    expect(calls).toEqual([`PUT ${url}`, `GET ${url}`, `PUT ${url}`]);
    expect(toasts).toEqual([]);
    expect(attached()).toEqual([]);
  });

  it("a refusal that arrives after the chat changed says nothing and leaves the new chips alone", async () => {
    let release = (): void => undefined;
    const { sc, currentChatId, toasts, attached } = mount(
      "c1",
      () =>
        new Promise((r) => (release = () => r(refus(422, "secret_unverified", "Secret 'a' is unverified")))),
    );
    const done = sc.toggle(INTRANET);
    await tick();
    currentChatId.value = "c2";
    sc.applyFromChat([], "c2");
    release();
    await done;
    expect(toasts).toEqual([]);
    expect(attached()).toEqual([]);
  });

  it("the chips of a chat already left are ignored", async () => {
    const s = heldServer([1]);
    s.sc.applyFromChat([1], "c1");
    await tick();
    s.currentChatId.value = "c2";
    s.sc.applyFromChat([], "c2");
    await s.giveAll();
    expect(s.attached()).toEqual([]);
  });
});
