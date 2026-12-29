// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/unsent.test.ts — a message the server has not accepted is never lost: server restarting, chat left at once, files still on their way, tab reloaded, chat deleted elsewhere. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTabSession } from "../../../src/app/root/tab-session";
import { forgetChat } from "../../../src/features/chat/history/opening";
import { answered, closeBench, fakeServer, livePage, openBench, settle } from "../live-page";
import type { FakeServer } from "../live-page";

type Page = Awaited<ReturnType<typeof livePage>>;

/** Longer than the wait between two attempts while the server restarts. */
const NEXT_ATTEMPT = 3500;

const two = (): FakeServer => fakeServer({ c1: answered("One", "aa"), c2: answered("Two", "bb") });

/** Uploads to the sandbox, by path; `held` keeps them open. */
const uploads = { paths: [] as string[], held: false };

beforeEach(() => {
  openBench();
  forgetChat();
  sessionStorage.clear();
  Object.assign(uploads, { paths: [], held: false });
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      upload = {};
      status = 200;
      responseText = "{}";
      onload: (() => void) | null = null;
      onabort: (() => void) | null = null;
      #path = "";
      open(_method: string, url: string): void {
        this.#path = new URL(url, "http://x").searchParams.get("path") ?? "";
      }
      send(): void {
        if (uploads.held) return;
        uploads.paths.push(this.#path);
        queueMicrotask(() => this.onload?.());
      }
      abort(): void {
        this.onabort?.();
      }
    },
  );
});
afterEach(closeBench);

const pdf = () => [{ name: "a.pdf", file: new File(["%PDF"], "a.pdf"), size: 4 }];

/** The tab is reloaded: a new page, from the snapshot the former one leaves. */
async function reload(server: FakeServer, page: Page): Promise<Page> {
  const tab = ({ api, r }: Page) =>
    createTabSession({
      user: ref({ id: 1 }),
      messages: r.messages,
      currentChatId: r.currentChatId,
      showToast: () => undefined,
      chat: () => api,
    } as never);
  tab(page).saveSession();
  const next = await livePage(server, "");
  tab(next).restoreSession();
  await settle();
  return next;
}

describe("the server restarts", () => {
  it("the message waits, leaves once the server is back, and its answer is read", async () => {
    const server = two();
    const p = await livePage(server);
    server.restarting = true;
    await p.send("Mine");
    expect([p.api.reconnecting.value, p.api.statusText.value]).toEqual([
      true,
      "Redémarrage du serveur : votre message partira juste après.",
    ]);
    await settle(20_000);
    server.restarting = false;
    await settle(NEXT_ATTEMPT);
    await server.end();
    expect(p.shown()).toEqual(["One", "One answered", "Mine", "Done"]);
    expect([server.stored(), p.composer()[0], p.toasts]).toEqual([p.shown(), "", []]);
  });

  it("chat left meanwhile: nothing leaves by itself, the message is in the composer when it is opened again", async () => {
    const server = two();
    const p = await livePage(server);
    server.restarting = true;
    await p.send("Mine");
    await p.open("c2");
    expect([p.api.reconnecting.value, p.composer()[0]]).toEqual([false, ""]);
    await settle(NEXT_ATTEMPT);
    server.restarting = false;
    await settle(NEXT_ATTEMPT * 2);
    expect([server.stored("c1"), server.stored("c2")]).toEqual([
      ["One", "One answered"],
      ["Two", "Two answered"],
    ]);
    await p.open("c1");
    expect(p.composer()[0]).toBe("Mine");
  });

  it("first message of a new chat: the chat is created once the server is back, and holds it", async () => {
    const server = two();
    const p = await livePage(server, "");
    server.restarting = true;
    await p.send("First");
    server.restarting = false;
    server.nextChat = "n1";
    await settle(NEXT_ATTEMPT);
    await server.end("n1");
    expect([server.stored("n1"), p.r.currentChatId.value, server.threads["new"]]).toEqual([
      ["First", "Done"],
      "n1",
      undefined,
    ]);
    await p.open("n1");
    expect(p.composer()[0]).toBe("");
  });

  it("it does not come back: an error in the thread, and the message stays in this page", async () => {
    const server = two();
    const p = await livePage(server);
    server.restarting = true;
    await p.send("Mine");
    server.down = true;
    await settle(260_000);
    expect(p.r.messages.value.at(-1)).toMatchObject({ isError: true, errorKind: "network" });
    Object.assign(server, { restarting: false, down: false });
    await p.open("c2");
    await p.open("c1");
    expect(p.composer()[0]).toBe("Mine");
  });
});

describe("chat left right after a message was sent", () => {
  it("the request is not cut: the chat gets the message and its answer, the other one nothing", async () => {
    const server = two();
    const p = await livePage(server);
    server.postMs = 300;
    p.r.inputMessage.value = "Mine";
    void p.api.sendMessage();
    await settle(50);
    await p.open("c2");
    await settle(400);
    expect([p.shown(), p.api.activeRunIds.value]).toEqual([["Two", "Two answered"], ["c1"]]);
    await server.end();
    await p.open("c1");
    expect([p.shown(), p.composer()[0]]).toEqual([["One", "One answered", "Mine", "Done"], ""]);
  });

  it("sent while another chat opens: the text stays in the composer", async () => {
    const server = two();
    const p = await livePage(server);
    server.readMs = 500;
    await p.open("c2");
    await p.send("For Two");
    await settle(500);
    expect([p.composer()[0], server.posts, p.r.currentChatId.value]).toEqual(["For Two", [], "c2"]);
  });
});

describe("chat opened again while its message is still on its way", () => {
  it("accepted: it does not come back too", async () => {
    const server = two();
    const p = await livePage(server);
    server.wayMs = 500;
    await p.send("Mine");
    await p.open("c2");
    await p.open("c1");
    expect([p.composer()[0], p.toasts]).toEqual(["", []]);
    await settle(500);
    await server.end();
    await p.open("c2");
    await p.open("c1");
    expect([p.shown(), p.composer()[0]]).toEqual([["One", "One answered", "Mine", "Done"], ""]);
  });

  it("not received: it comes back then, and nothing more leaves by itself", async () => {
    const server = two();
    const p = await livePage(server);
    server.wayMs = 500;
    await p.send("Mine");
    await p.open("c2");
    await p.open("c1");
    p.r.inputMessage.value = "Next";
    server.down = true;
    await settle(500);
    Object.assign(server, { down: false, wayMs: 0 });
    await settle(NEXT_ATTEMPT * 2);
    expect([p.composer()[0], server.posts.length]).toEqual(["Mine\n\nNext", 1]);
  });

  it("it keeps the tools it was sent with, whatever the chat on screen has", async () => {
    const server = two();
    const p = await livePage(server);
    p.api.localTools.value = { web: true, office: false };
    server.down = true;
    await p.send("Mine");
    server.down = false;
    await p.open("c2");
    p.api.localTools.value = { web: false, office: true };
    await settle(NEXT_ATTEMPT);
    expect(server.posts.map((b) => [b.chat_id, b.active_mcp_servers[0]?.filter_categories])).toEqual([
      ["c1", ["web"]],
      ["c1", ["web"]],
    ]);
  });
});

describe("first message of a new chat, whose creation takes time", () => {
  /** An older chat, whose messages carry no run. */
  const withOld = (): FakeServer =>
    fakeServer({ ...two().threads, old: [{ role: "user", content: "Long ago" }] });

  it("chat left, and no creation: the message never goes to the one opened since", async () => {
    const server = withOld();
    const p = await livePage(server, "");
    server.newMs = 300;
    await p.send("First");
    await p.open("old");
    await settle(300);
    expect([server.stored("old"), server.stored("new"), p.shown()]).toEqual([
      ["Long ago"],
      ["First"],
      ["Long ago"],
    ]);
  });

  it("stopped, then another chat is opened: that one stays on screen, the message waits in its own", async () => {
    const server = withOld();
    const p = await livePage(server, "");
    Object.assign(server, { newMs: 300, nextChat: "n1" });
    await p.send("First");
    p.api.stopGeneration();
    await p.open("old");
    await settle(300);
    expect([p.r.currentChatId.value, p.shown(), server.posts]).toEqual(["old", ["Long ago"], []]);
    await p.open("n1");
    expect(p.composer()[0]).toBe("First");
  });

  it("another new chat asked for meanwhile: the message goes to its own, the page stays blank", async () => {
    const server = two();
    const p = await livePage(server, "");
    Object.assign(server, { newMs: 300, nextChat: "n1" });
    await p.send("First");
    void p.api.startNewChat();
    await settle(400);
    expect([p.composer()[0], p.r.currentChatId.value, server.stored("n1")]).toEqual(["", null, ["First"]]);
  });

  it("tab reloaded meanwhile: the message is back in the composer of a blank page", async () => {
    const server = two();
    const p = await livePage(server, "");
    server.newMs = 10_000;
    await p.send("First");
    const next = await reload(server, p);
    expect([next.composer()[0], next.shown(), next.r.currentChatId.value]).toEqual(["First", [], null]);
  });
});

describe("files on their way to the sandbox", () => {
  it("written in the folder of the chat, created first for a new one", async () => {
    const server = two();
    server.nextChat = "n1";
    const p = await livePage(server, "");
    p.api.attachedFiles.value = pdf();
    await p.send("Sum it up");
    expect(uploads.paths).toEqual([expect.stringMatching(/^attachments\/n1\/[-_\d]+\/a\.pdf$/u)]);
    expect(server.stored("n1")?.[0]).toContain(`/work/${uploads.paths[0]} (4 bytes)`);
  });

  it("chat that cannot be created: the message and its file stay in the composer, and it is said", async () => {
    const server = two();
    const p = await livePage(server, "");
    p.api.attachedFiles.value = pdf();
    await p.send("Sum it up");
    expect([p.composer(), server.posts, p.toasts]).toEqual([
      ["Sum it up", ["a.pdf"], []],
      [],
      [expect.stringContaining("a.pdf n'a pas pu être envoyé")],
    ]);
  });

  it("chat left before the end: the message and its file wait there, not in the other one", async () => {
    const server = two();
    const p = await livePage(server);
    uploads.held = true;
    p.api.attachedFiles.value = pdf();
    await p.send("Sum it up");
    await p.open("c2");
    expect([p.composer(), p.toasts]).toEqual([["", [], []], []]);
    await p.open("c1");
    expect([p.composer(), server.posts.length]).toEqual([["Sum it up", ["a.pdf"], []], 0]);
    uploads.held = false;
    await p.send();
    await server.end();
    expect(server.stored()?.at(-2)).toContain("Sum it up");
  });

  it("chat gone when the message comes back: its file is written again under the new one", async () => {
    const server = two();
    server.nextChat = "n1";
    const p = await livePage(server);
    server.restarting = true;
    p.api.attachedFiles.value = pdf();
    await p.send("Sum it up");
    await p.open("c2");
    delete server.threads["c1"];
    forgetChat();
    await p.open("c1");
    server.restarting = false;
    void p.api.startNewChat();
    await settle();
    expect(p.composer()).toEqual(["Sum it up", ["a.pdf"], []]);
    await p.send();
    expect(uploads.paths.map((x) => x.split("/")[1])).toEqual(["c1", "n1"]);
  });
});

describe("a message without a chat any more", () => {
  it("its chat turns out to be deleted while the page is blank: the message is there at once", async () => {
    const server = two();
    const p = await livePage(server);
    server.restarting = true;
    await p.send("Mine");
    delete server.threads["c1"];
    forgetChat();
    void p.api.startNewChat();
    await settle();
    server.restarting = false;
    await p.open("c1");
    expect(p.composer()[0]).toBe("Mine");
  });

  it("another one is accepted from a blank page: it is not forgotten", async () => {
    const server = two();
    const p = await livePage(server);
    server.restarting = true;
    await p.send("Mine");
    await p.open("c2");
    delete server.threads["c1"];
    forgetChat();
    await p.open("c1");
    server.restarting = false;
    server.nextChat = "n1";
    p.r.currentChatId.value = null;
    p.r.messages.value = [];
    await p.send("Other");
    await server.end("n1");
    void p.api.startNewChat();
    await settle();
    expect(p.composer()[0]).toBe("Mine");
  });
});

describe("tab reloaded", () => {
  it("the message comes back with its files and skills; one the server had taken does not", async () => {
    for (const taken of [false, true]) {
      const server = two();
      const p = await livePage(server);
      p.api.attachedFiles.value = [{ name: "a.txt", content: "A" }];
      p.api.pinnedSkills.value = [{ name: "review" }];
      server.restarting = !taken;
      server.postMs = 10_000;
      await p.send("Mine");
      const next = await reload(server, p);
      expect(next.composer()).toEqual(taken ? ["", [], []] : ["Mine", ["a.txt"], ["review"]]);
      closeBench();
      openBench();
    }
  });

  it("chat deleted elsewhere: the message is in the composer of a new chat", async () => {
    const server = two();
    const p = await livePage(server);
    server.restarting = true;
    await p.send("Mine");
    delete server.threads["c1"];
    const next = await reload(server, p);
    expect([next.composer()[0], next.shown(), next.r.currentChatId.value]).toEqual(["Mine", [], null]);
  });

  it("too large for the browser with its photo: the text is kept, the photo is said to be lost", async () => {
    for (const chat of ["c1", ""]) {
      const kept = new Map<string, string>();
      vi.stubGlobal("sessionStorage", {
        getItem: (key: string) => kept.get(key) ?? null,
        removeItem: (key: string) => void kept.delete(key),
        setItem: (key: string, value: string) => {
          if (value.length > 5000) throw new DOMException("full", "QuotaExceededError");
          kept.set(key, value);
        },
      });
      const server = two();
      const p = await livePage(server, chat);
      server.restarting = true;
      p.api.attachedFiles.value = [
        { name: "photo.png", isImage: true, content: "data:image/png;base64," + "A".repeat(6000) },
        { name: "a.txt", content: "A" },
      ];
      await p.send("Look");
      const next = await reload(server, p);
      expect([next.composer(), next.shown()]).toEqual([
        ["Look", ["a.txt"], []],
        chat ? ["One", "One answered"] : [],
      ]);
      expect(next.toasts).toContainEqual(expect.stringContaining("photo.png n'a pas pu être envoyé"));
      closeBench();
      openBench();
    }
  });

  it("a file not written yet cannot be kept: it is said, the text is there when its chat is opened", async () => {
    const server = two();
    const p = await livePage(server);
    uploads.held = true;
    p.api.attachedFiles.value = pdf();
    await p.send("Sum it up");
    await p.open("c2");
    const next = await reload(server, p);
    expect(next.toasts).toEqual([expect.stringContaining("a.pdf n'a pas pu être envoyé")]);
    await next.open("c1");
    expect(next.composer()).toEqual(["Sum it up", [], []]);
  });
});
