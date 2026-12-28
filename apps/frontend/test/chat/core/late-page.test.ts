// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/late-page.test.ts — a page that is behind its chat (another tab, a connection cut during an answer) erases nothing the server holds and loses no message: the thread is read again and the message goes back to the composer. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { answered, closeBench, fakeServer, livePage, openBench, settle } from "../live-page";

const MESSAGE_BACK = [expect.stringContaining("Votre message n'est pas parti")];
/** Longer than all the attempts after a cut. */
const ALL_ATTEMPTS = 5000;

beforeEach(openBench);
afterEach(closeBench);

describe("a page the chat went on without", () => {
  it("erases nothing: thread up to date, message back with its files and skills, then accepted", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const [a, b] = [await livePage(server), await livePage(server)];
    await a.send("From A");
    await server.end();
    b.api.attachedFiles.value = [{ name: "a.txt", content: "A" }];
    b.api.pinnedSkills.value = [{ name: "review" }];
    await b.send("From B");
    expect(server.stored()).toEqual(["One", "One answered", "From A", "Done"]);
    expect(b.shown()).toEqual(server.stored());
    expect(b.composer()).toEqual(["From B", ["a.txt"], ["review"]]);
    expect(b.toasts).toEqual(MESSAGE_BACK);
    await b.send();
    await server.end();
    expect(server.stored()?.slice(2)).toEqual([
      "From A",
      "Done",
      expect.stringMatching(/a\.txt[^]*From B$/),
      "Done",
    ]);
    expect([server.posts.at(-1)?.pinned_skills, b.composer()]).toEqual([["review"], ["", [], []]]);
  });

  it("while the other one is being answered: that answer is followed, the message comes back", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const [a, b] = [await livePage(server), await livePage(server)];
    await a.send("From A");
    await b.send("From B");
    expect([b.composer()[0], b.toasts, b.r.isStreaming.value]).toEqual(["From B", MESSAGE_BACK, true]);
    await server.end();
    expect(b.shown()).toEqual(["One", "One answered", "From A", "Done"]);
    await b.send();
    await server.end();
    expect(server.stored()?.slice(2)).toEqual(["From A", "Done", "From B", "Done"]);
  });

  it("edits, regenerates or continues nothing; only a text written comes back", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const pages = [
      await livePage(server),
      await livePage(server),
      await livePage(server),
      await livePage(server),
    ];
    const [a, edits, regenerates, resumes] = pages as [(typeof pages)[0], ...typeof pages];
    await a.send("From A");
    await server.end();
    edits!.api.editMessageText.value = "One, edited";
    void edits!.api.submitEditMessage(0);
    void regenerates!.api.retryGeneration(1);
    Object.assign(resumes!.r.messages.value, [
      resumes!.r.messages.value[0],
      { role: "assistant", content: "One answered", isTruncated: true },
    ]);
    void resumes!.api.continueGeneration();
    await settle();
    for (const p of [edits!, regenerates!, resumes!])
      expect(p.shown()).toEqual(["One", "One answered", "From A", "Done"]);
    expect(server.stored()).toEqual(a.shown());
    expect([edits!.composer()[0], edits!.toasts]).toEqual(["One, edited", MESSAGE_BACK]);
    for (const p of [regenerates!, resumes!])
      expect([p.composer()[0], p.toasts]).toEqual(["", [expect.stringContaining("sans cet onglet")]]);
  });

  it("up to date, may edit and regenerate what it has seen", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const p = await livePage(server);
    await p.send("Two");
    await server.end();
    void p.api.retryGeneration(3);
    await settle();
    await server.end();
    p.api.editMessageText.value = "One, edited";
    void p.api.submitEditMessage(0);
    await settle();
    await server.end();
    expect([server.stored(), p.toasts]).toEqual([["One, edited", "Done"], []]);
  });

  it("text typed and file joined since the send stay after the message that comes back", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const [a, b] = [await livePage(server), await livePage(server)];
    await a.send("From A");
    await server.end();
    server.postMs = 300;
    await b.send("From B");
    b.r.inputMessage.value = "Next one";
    b.api.attachedFiles.value.push({ name: "b.txt", content: "B" });
    await settle(500);
    expect(b.composer()).toEqual(["From B\n\nNext one", ["b.txt"], []]);
  });
});

describe("an answer this page has only a part of", () => {
  it("ended on the server while the connection was lost: the next message does not erase it", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const p = await livePage(server);
    await p.send("Two");
    await server.write("Do");
    server.down = true;
    server.cut();
    await settle(ALL_ATTEMPTS);
    await server.end();
    server.down = false;
    await p.send("Three");
    expect(server.stored()).toEqual(["One", "One answered", "Two", "Done"]);
    expect([p.shown(), p.composer()[0]]).toEqual([server.stored(), "Three"]);
  });

  it("sent again after a cut: its own answer is followed or found, nothing comes back", async () => {
    for (const ended of [false, true]) {
      const server = fakeServer({ c1: answered("One", "aa") });
      const p = await livePage(server);
      await p.send("Two");
      server.cut();
      if (ended) await server.end();
      await settle(2000);
      if (!ended) await server.end();
      expect(new Set(server.posts.map((b) => b.run_id)).size).toBe(1);
      expect([p.shown(), p.composer()[0], p.toasts]).toEqual([
        ["One", "One answered", "Two", "Done"],
        "",
        [],
      ]);
    }
  });

  it("stopped: the next message leaves at once; stop not received: the answer it went on with is kept", async () => {
    for (const deaf of [false, true]) {
      const server = fakeServer({ c1: answered("One", "aa") });
      server.deaf = deaf;
      const p = await livePage(server);
      await p.send("Two");
      await server.write("Do");
      p.api.stopGeneration();
      await settle();
      if (deaf) await server.end();
      await p.send("Three");
      expect(p.composer()[0]).toBe(deaf ? "Three" : "");
      expect(server.stored()?.at(-1)).toBe(deaf ? "Done" : "Three");
    }
  });
});

describe("a message the server has not accepted", () => {
  it("stopped while it waits to be tried again: never leaves, whatever is sent since", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const p = await livePage(server);
    server.down = true;
    await p.send("Two");
    p.api.stopGeneration();
    server.down = false;
    await p.send("Three");
    await server.end();
    await settle(ALL_ATTEMPTS);
    expect(server.posts.map((b) => b.messages.at(-1)?.content)).toEqual(["Two", "Three"]);
    expect(server.stored()?.slice(2)).toEqual(["Two", "Three", "Done"]);
  });

  it("stopped before the server had its turn ready: the answer made all the same is not erased", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const p = await livePage(server);
    Object.assign(server, { postMs: 300, early: true });
    await p.send("Two");
    p.api.stopGeneration();
    await settle(400);
    await server.end();
    await p.send("Three");
    await settle(400);
    expect([p.shown(), p.composer()[0]]).toEqual([["One", "One answered", "Two", "Done"], "Three"]);
    expect(server.stored()).toEqual(p.shown());
  });

  it("back in the composer while it waits to be tried again: leaves only when it is sent again", async () => {
    const server = fakeServer({ c1: answered("One", "aa"), c2: answered("Other", "bb") });
    const p = await livePage(server);
    server.down = true;
    await p.send("Two");
    server.down = false;
    await p.open("c2");
    await p.open("c1");
    await settle(ALL_ATTEMPTS);
    expect([p.composer()[0], server.posts.length]).toEqual(["Two", 1]);
    expect(server.stored()).toEqual(["One", "One answered"]);
  });

  it("refused as another turn is joined: comes back at once, not at the end of that turn", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const [a, b] = [await livePage(server), await livePage(server)];
    await a.send("From A");
    server.readMs = 200;
    await b.send("From B");
    void b.api.attachRun("c1", { run_id: server.posts[0]!.run_id, base_count: 3, user_message: "From A" });
    await settle(300);
    expect([b.shown().slice(0, 3), b.composer()[0]]).toEqual([["One", "One answered", "From A"], "From B"]);
    expect(b.toasts).toEqual(MESSAGE_BACK);
  });

  it("chat left meanwhile: comes back when it is opened again, never in the other one", async () => {
    const server = fakeServer({ c1: answered("One", "aa"), c2: answered("Two", "bb") });
    const [a, b] = [await livePage(server), await livePage(server)];
    await a.send("From A");
    await server.end();
    server.postMs = 300;
    await b.send("From B");
    await b.open("c2");
    await settle(500);
    expect([b.shown(), b.composer()[0], b.toasts]).toEqual([["Two", "Two answered"], "", []]);
    await b.open("c1");
    expect([b.shown(), b.composer()[0], b.toasts]).toEqual([server.stored(), "From B", MESSAGE_BACK]);
  });

  it("accepted before the chat was left: does not come back", async () => {
    const server = fakeServer({ c1: answered("One", "aa"), c2: answered("Two", "bb") });
    const p = await livePage(server);
    server.postMs = 300;
    await p.send("Mine");
    await p.open("c2");
    await p.open("c1");
    await server.end();
    expect([p.shown(), p.composer()[0], p.toasts]).toEqual([["One", "One answered", "Mine", "Done"], "", []]);
  });

  it("chat left while its message is tried again: it goes with what the page knew of that chat", async () => {
    const server = fakeServer({ c1: answered("One", "aa"), c2: answered("Other", "bb") });
    const p = await livePage(server);
    server.down = true;
    await p.send("Two");
    server.down = false;
    await p.open("c2");
    await settle(ALL_ATTEMPTS);
    await server.end("c1");
    expect(server.stored()).toEqual(["One", "One answered", "Two", "Done"]);
    await p.open("c1");
    expect([p.shown(), p.composer()[0]]).toEqual([server.stored(), ""]);
  });

  it("sent while its chat is being read again, and accepted: the thread keeps it, nothing comes back", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const p = await livePage(server);
    Object.assign(server, { readMs: 200, postMs: 400 });
    void p.api.loadChat("c1", { force: true });
    await p.send("Two");
    await settle(600);
    expect(p.shown().slice(0, 3)).toEqual(["One", "One answered", "Two"]);
    await server.end();
    expect([p.shown(), p.composer()[0], p.toasts]).toEqual([server.stored(), "", []]);
  });

  it("sent while the thread is read again after a refusal: refused in turn, both come back", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const [a, b] = [await livePage(server), await livePage(server)];
    await a.send("From A");
    await server.end();
    server.readMs = 200;
    await b.send("First");
    await b.send("Second");
    await settle(400);
    expect([b.shown(), server.stored()]).toEqual([a.shown(), a.shown()]);
    expect([b.composer()[0], b.toasts]).toEqual(["First\n\nSecond", MESSAGE_BACK]);
  });

  it("thread that cannot be read: stays on screen, comes back once it is", async () => {
    const server = fakeServer({ c1: answered("One", "aa"), c2: [] });
    const [a, b] = [await livePage(server), await livePage(server)];
    await a.send("From A");
    await server.end();
    server.unreadable = true;
    await b.send("From B");
    expect([b.shown().slice(0, 3), b.r.messages.value.at(-1)?.isError]).toEqual([
      ["One", "One answered", "From B"],
      true,
    ]);
    server.unreadable = false;
    void b.api.retryGeneration(3);
    await settle();
    expect([b.shown(), b.composer()[0]]).toEqual([server.stored(), "From B"]);
  });

  it("sent from the snapshot of a reloaded tab, before the chat is read again: the thread keeps it, then it comes back", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const p = await livePage(server);
    void p.api.startNewChat();
    Object.assign(p.r.messages, { value: answered("One", "aa") });
    p.r.currentChatId.value = "c1";
    Object.assign(server, { readMs: 200, postMs: 400 });
    void p.api.loadChat("c1", { force: true, resumed: true });
    await p.send("Two");
    await settle(200);
    expect(p.shown().slice(0, 3)).toEqual(["One", "One answered", "Two"]);
    await settle(400);
    expect([p.shown(), p.composer()[0], p.toasts]).toEqual([["One", "One answered"], "Two", MESSAGE_BACK]);
  });

  it("sent again by hand after a failure and accepted: does not come back later", async () => {
    const server = fakeServer({ c1: answered("One", "aa"), c2: [] });
    const p = await livePage(server);
    server.down = true;
    await p.send("Two");
    await settle(ALL_ATTEMPTS);
    server.down = false;
    void p.api.retryGeneration(3);
    await settle();
    await server.end();
    await p.open("c2");
    await p.open("c1");
    expect([p.shown(), p.composer()[0]]).toEqual([["One", "One answered", "Two", "Done"], ""]);
  });

  it("signed out: forgotten", async () => {
    const server = fakeServer({ c1: answered("One", "aa") });
    const p = await livePage(server);
    server.down = true;
    await p.send("Two");
    await settle(ALL_ATTEMPTS);
    p.api.resetOnLogout();
    server.down = false;
    p.r.messages.value = [];
    p.r.currentChatId.value = null;
    await p.open("c1");
    expect([p.shown(), p.composer()[0]]).toEqual([["One", "One answered"], ""]);
  });
});
