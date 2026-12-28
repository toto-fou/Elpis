// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/address-sync.test.ts — address of each page, history entries written, Back and Forward, address kept through an outside sign-in. */
import { createApp, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAddressSync } from "../../src/app/root/address-sync";
import { addressPath, keepReturnAddress, readAddress } from "../../src/platform/address";
import type { Address } from "../../src/platform/address";

let stop: (() => void) | null = null;
beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.restoreAllMocks();
});

function mount(path = "/") {
  window.history.replaceState(null, "", path);
  const s = {
    signed: ref(true),
    currentView: ref("chat"),
    currentChatId: ref<string | null>(null),
    openingChat: ref<string | null>(null),
    isStreaming: ref(false),
    project: ref<string | null>(null),
    projects: ref(["p5"]),
    form: false,
    failedChat: ref<string | null>(null),
    messages: 0,
    deleted: [] as string[],
    opened: [] as string[],
  };
  let sync!: ReturnType<typeof createAddressSync>;
  const app = createApp({
    setup() {
      sync = createAddressSync({
        ...s,
        signedIn: () => s.signed.value,
        openProject: () => s.project.value,
        projectExists: (id) => s.projects.value.includes(id),
        open: (a: Address) => {
          s.opened.push(addressPath(a));
          s.currentView.value = a.view;
          s.project.value = a.project;
          if (a.view === "chat") {
            s.openingChat.value = a.chat;
            if (a.chat === null) s.currentChatId.value = null;
          }
        },
        closeLayer: () => s.form,
        chatIsNew: () => s.isStreaming.value || s.messages === 0,
        chatDeleted: (id: string) => s.deleted.includes(id),
      });
      return () => null;
    },
  });
  app.mount(document.createElement("div"));
  stop = () => app.unmount();
  const push = vi.spyOn(window.history, "pushState");
  const back = (to: string, state: unknown = null) => {
    window.history.replaceState(state, "", to);
    window.dispatchEvent(new PopStateEvent("popstate", { state }));
  };
  return { s, sync, push, back };
}

describe("addresses", () => {
  it.each(["/", "/chat/ab12", "/projects", "/projects/p5", "/routines", "/studio", "/agents"])(
    "%s reads back as it is written",
    (path) => expect(addressPath(readAddress(path))).toBe(path),
  );
  it.each(["/chat/", "/chat/a/b", "/chat/..%2Fadmin", "/projects/a/b", "/projects/a.b", "/elsewhere"])(
    "%s opens the new chat",
    (path) => expect(addressPath(readAddress(path))).toBe("/"),
  );
});

describe("the address follows the page", () => {
  it("one entry per chat opened, from the click", async () => {
    const { s, push } = mount();
    s.openingChat.value = "a";
    await nextTick();
    expect(location.pathname).toBe("/chat/a");
    s.currentChatId.value = "a";
    s.openingChat.value = null;
    await nextTick();
    expect(push).toHaveBeenCalledTimes(1);
  });
  it("from a page to another chat: no entry for the chat left behind", async () => {
    const { s, push } = mount("/projects");
    s.currentView.value = "projects";
    s.currentChatId.value = "a";
    await nextTick();
    push.mockClear();
    s.currentView.value = "chat";
    s.openingChat.value = "b";
    await nextTick();
    expect(push.mock.calls.map((c) => c[2])).toEqual(["/chat/b"]);
  });
  it("a new chat that gets its id, a refused chat and a deleted project replace the entry", async () => {
    const { s, push } = mount();
    s.isStreaming.value = true;
    s.currentChatId.value = "new";
    await nextTick();
    expect(location.pathname).toBe("/chat/new");
    expect(push).not.toHaveBeenCalled();
    s.isStreaming.value = false;
    s.openingChat.value = "gone";
    await nextTick();
    push.mockClear();
    s.openingChat.value = null;
    await nextTick();
    expect(location.pathname).toBe("/chat/new");
    s.currentView.value = "projects";
    s.project.value = "p9";
    await nextTick();
    push.mockClear();
    s.project.value = null;
    await nextTick();
    expect(location.pathname).toBe("/projects");
    expect(push).not.toHaveBeenCalled();
  });
  it("plan mode: the chat created before its first message replaces the new chat; a kept chat does not", async () => {
    const { s, push } = mount();
    s.currentChatId.value = "new";
    await nextTick();
    expect([location.pathname, push.mock.calls.length]).toEqual(["/chat/new", 0]);
    s.currentChatId.value = null;
    await nextTick();
    push.mockClear();
    s.messages = 2;
    s.currentChatId.value = "kept";
    await nextTick();
    expect(push.mock.calls.map((c) => c[2])).toEqual(["/chat/kept"]);
  });
  it("an empty chat opened from another page leaves that page in the history", async () => {
    const { s, push } = mount("/routines");
    s.currentView.value = "routines";
    await nextTick();
    push.mockClear();
    s.currentView.value = "chat";
    s.currentChatId.value = "empty";
    await nextTick();
    expect(push.mock.calls.map((c) => c[2])).toEqual(["/chat/empty"]);
  });
  it("a deleted chat leaves no entry to come back to", async () => {
    const { s, push } = mount("/chat/a");
    s.currentChatId.value = "a";
    await nextTick();
    s.deleted.push("a");
    s.currentChatId.value = null;
    await nextTick();
    expect([location.pathname, push.mock.calls.length]).toEqual(["/", 0]);
  });
  it("a chat that failed to open for a passing reason keeps its address", async () => {
    const { s } = mount("/chat/a");
    s.openingChat.value = "a";
    await nextTick();
    s.failedChat.value = "a";
    s.openingChat.value = null;
    await nextTick();
    expect(location.pathname).toBe("/chat/a");
    s.failedChat.value = null;
    await nextTick();
    expect(location.pathname).toBe("/");
  });
  it("signed out: the address stays for the next sign-in; a voluntary sign-out clears it", async () => {
    const { s, sync } = mount("/chat/a");
    s.currentChatId.value = "a";
    await nextTick();
    s.signed.value = false;
    s.currentChatId.value = null;
    await nextTick();
    expect(location.pathname).toBe("/chat/a");
    sync.reset();
    expect(location.pathname).toBe("/");
  });
});

describe("Back and Forward", () => {
  it("open the page of the address, without a new entry", async () => {
    const { s, push, back } = mount();
    back("/chat/b");
    await nextTick();
    back("/routines");
    await nextTick();
    back("/projects/p5");
    await nextTick();
    expect(s.opened).toEqual(["/chat/b", "/routines", "/projects/p5"]);
    expect(push).not.toHaveBeenCalled();
  });
  it("a form open over the page is closed first, and the page stays", async () => {
    const { s, back } = mount();
    s.currentView.value = "routines";
    await nextTick();
    s.form = true;
    back("/chat/a");
    expect(s.opened).toEqual([]);
    expect(location.pathname).toBe("/routines");
  });
  it("after closing a window, comes back to the entry left instead of writing one", async () => {
    const { s, push, back } = mount("/chat/a");
    const go = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    s.currentChatId.value = "a";
    await nextTick();
    s.openingChat.value = "b";
    await nextTick();
    expect(push.mock.calls.map((c) => c[0])).toEqual([{ elpis: 1 }]);
    push.mockClear();
    s.form = true;
    back("/chat/a", { elpis: 0 });
    expect(go.mock.calls).toEqual([[1]]);
    back("/chat/b", { elpis: 1 });
    s.form = false;
    back("/chat/a", { elpis: 0 });
    expect(s.opened).toEqual(["/chat/a"]);
    s.form = true;
    s.currentView.value = "routines";
    back("/chat/b", { elpis: 1 });
    expect(go).toHaveBeenLastCalledWith(-1);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("start-up", () => {
  it("opens the address asked for", () => {
    const { s, sync } = mount("/chat/a");
    sync.start(sync.asked());
    expect(s.opened).toEqual(["/chat/a"]);
  });
  it("comes back to the page asked for after an outside sign-in, once", () => {
    keepReturnAddress("/projects/p5");
    const { s, sync } = mount("/");
    sync.start(sync.asked());
    expect(s.opened).toEqual(["/projects/p5"]);
    expect(location.pathname).toBe("/projects/p5");
    expect(sessionStorage.length).toBe(0);
  });
  it("a failed sign-in, back on `/`, keeps the page asked for; a voluntary sign-out forgets it", () => {
    keepReturnAddress("/chat/a");
    keepReturnAddress("/");
    const { sync } = mount("/");
    expect(sync.asked().chat).toBe("a");
    keepReturnAddress("/chat/a");
    sync.reset();
    expect(sync.asked().chat).toBeNull();
  });
  it("a chat resumed from the tab replaces the new chat's address", () => {
    const { s, sync, push } = mount("/");
    s.currentChatId.value = "a";
    sync.start(sync.asked());
    expect(location.pathname).toBe("/chat/a");
    expect(push).not.toHaveBeenCalled();
  });
});
