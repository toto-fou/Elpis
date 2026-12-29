// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/composer.test.ts — composer: @mention (open before the tree answers, tree reread behind, filter, recents, attachment, limit), keyboard cascade, catalogue shared by the "/" and "+" menus; MentionMenu, AttachmentChips, InputArea. */
import { createApp, h, nextTick, reactive, ref, shallowRef } from "vue";
import type { App, VNode } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import MentionMenu from "../../../src/components/chat/composer/MentionMenu.vue";
import AttachmentChips from "../../../src/components/chat/composer/AttachmentChips.vue";
import InputArea from "../../../src/components/chat/composer/InputArea.vue";
import { createComposer } from "../../../src/features/chat/composer/composer";
import type { Attachment, MentionFile } from "../../../src/features/chat/composer/composer";
import type { SessionManager } from "../../../src/features/auth/session";
import { clientSurFetch, COMPTE_B, json, sessionDeTest } from "../../aides";
import { mountSlash } from "./slash-fixture";

let app: App | null = null;

function mount(render: () => VNode | VNode[]): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render });
  app.mount(host);
  return host;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  localStorage.clear();
});

const TREE = {
  items: [
    { type: "dir", path: "src", children: [{ type: "file", path: "src/main.py", name: "main.py" }] },
    { type: "file", path: "README.md", name: "README.md" },
  ],
};
const README: MentionFile = { path: "README.md", name: "README.md" };

const CATALOGUE: Record<string, object> = {
  "/api/skills": { skills: [{ name: "review", domain: "code" }] },
  "/api/prompts": { items: [{ id: 1, title: "Summary", content: "Sum up." }] },
  "/api/prompts/shared": { items: [{ id: 7, title: "Received", content: "Read.", from_username: "bob" }] },
  "/api/prompt-templates": { items: [{ name: "bug", content: "{{x}}" }] },
};

type Answer = (url: string) => Response | null | Promise<Response | null>;

/** Composer on a real text area, over a server that gives `answer`. */
function mountComposer(answer: Answer, session: SessionManager = sessionDeTest(), hasTools = true) {
  const ta = document.createElement("textarea");
  document.body.appendChild(ta);
  const inputMessage = ref("");
  const attachedFiles = ref<Attachment[]>([]);
  const toasts: string[] = [];
  const urls: string[] = [];
  const sendMessage = vi.fn();
  const c = createComposer(
    { ref, nextTick, reactive },
    { inputRef: ref<HTMLTextAreaElement | null>(ta), inputMessage, attachedFiles },
    {
      http: clientSurFetch(async (url: string) => {
        urls.push(url);
        return answer(url);
      }, session),
      showToast: (m: string) => void toasts.push(m),
      sendMessage,
      letOpen: () => hasTools,
      openRefusal: (name: string) => "no tool: " + name,
      slash: () => mountSlash().context,
    },
  );
  const type = async (text: string): Promise<void> => {
    inputMessage.value = ta.value = text;
    ta.setSelectionRange(text.length, text.length);
    await c.handleInputInput();
  };
  const press = (key: string, init: KeyboardEventInit = {}): unknown =>
    c.handleInputKeydown(new KeyboardEvent("keydown", { key, cancelable: true, ...init }));
  const paths = (): string[] => c.mentionFiles.value.map((f) => f.path);
  const reads = (of: string): number => urls.filter((u) => u.startsWith(of)).length;
  const flush = (): Promise<void> => new Promise((ok) => setTimeout(ok, 0));
  return {
    c,
    inputMessage,
    attachedFiles,
    toasts,
    sendMessage,
    type,
    press,
    paths,
    reads,
    flush,
  };
}

/** Server of the tests: the tree, the catalogue, and the same content for every file. */
const server =
  (tree: () => object | Promise<object> = () => TREE): Answer =>
  async (url) => {
    if (url.startsWith("/api/sandbox/tree")) return json(await tree());
    return CATALOGUE[url] ? json(CATALOGUE[url]) : new Response("print(1)\n");
  };

describe("createComposer", () => {
  it("shows one message when the file tree for @ cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const m = mountComposer(() => null);
    await m.type("@a");
    await m.type("@ab");
    expect(m.toasts).toEqual(["Erreur réseau"]);
  });

  it("filters the files after @; the chosen one replaces @query and is attached, then comes first", async () => {
    const m = mountComposer(server());
    await m.type("see @mai");
    expect(m.c.showMentionDropdown.value).toBe(true);
    expect(m.paths()).toEqual(["src/main.py"]);
    await m.c.selectMention(m.c.mentionFiles.value[0]!);
    expect(m.inputMessage.value).toBe("see ");
    expect(m.attachedFiles.value).toEqual([{ name: "src/main.py", content: "print(1)\n", isMention: true }]);
    await m.type("@");
    expect(m.paths()[0]).toBe("src/main.py");
    expect(m.c.mentionRecentCount.value).toBe(1);
    expect(m.reads("/api/sandbox/tree")).toBe(1);
  });

  it("opens @ before the tree answers; after 30 s the former list stays and the chosen row follows its file", async () => {
    let tree: object = TREE;
    let release = (): void => undefined;
    const m = mountComposer(server(() => new Promise((ok) => (release = () => ok(tree)))));
    const shown = () => [m.c.showMentionDropdown.value, m.c.isMentionLoading.value, m.paths()];
    const chosen = () => m.paths()[m.c.mentionIndex.value];
    const first = m.type("@");
    expect(shown()).toEqual([true, true, []]);
    release();
    await first;
    expect(shown()).toEqual([true, false, ["README.md", "src/main.py"]]);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    try {
      tree = { items: [...TREE.items, { type: "file", path: "a.md", name: "a.md" }] };
      const second = m.type("@");
      expect(shown()).toEqual([true, false, ["README.md", "src/main.py"]]);
      m.press("ArrowDown");
      expect(chosen()).toBe("src/main.py");
      release();
      await second;
      expect(m.paths()).toEqual(["a.md", "README.md", "src/main.py"]);
      expect(chosen()).toBe("src/main.py");
    } finally {
      clock.mockRestore();
    }
    expect(m.reads("/api/sandbox/tree")).toBe(2);
  });

  it("moves with the arrows and closes with Escape in the list; Enter sends", async () => {
    const m = mountComposer(server());
    await m.type("@");
    m.press("ArrowDown");
    expect(m.c.mentionIndex.value).toBe(1);
    m.press("Escape");
    expect(m.c.showMentionDropdown.value).toBe(false);
    m.press("Enter", { repeat: true });
    // The Enter that validates a word of an input method.
    m.press("Enter", { isComposing: true });
    m.press("Enter", { keyCode: 229 });
    expect(m.sendMessage).not.toHaveBeenCalled();
    m.press("Enter");
    expect(m.sendMessage).toHaveBeenCalledOnce();
  });

  it("reads one catalogue for / and +: kept 30 s, reread after a change in the settings without being emptied", async () => {
    const m = mountComposer(server());
    const { catalogueSkills: skills, cataloguePrompts: prompts, templatesAll } = m.c;
    expect([skills.value, prompts.value, templatesAll.value]).toEqual([null, null, null]);
    m.c.preloadCatalogue();
    await m.flush();
    expect(skills.value?.map((s) => s.name)).toEqual(["review"]);
    expect(prompts.value?.map((p) => [p.id, p.shared])).toEqual([
      ["1", false],
      ["s7", true],
    ]);
    await m.type("/skills ");
    await m.type("/prompt ");
    expect([m.reads("/api/skills"), m.reads("/api/prompts"), m.reads("/api/prompt-templates")]).toEqual([
      1, 2, 1,
    ]);
    window.dispatchEvent(new Event("skills:changed"));
    expect(skills.value).toHaveLength(1);
    m.c.preloadCatalogue();
    expect(m.reads("/api/skills")).toBe(2);
    await m.flush();
    m.c.preloadCatalogue(true);
    expect(m.reads("/api/skills")).toBe(3);
    expect(skills.value).toHaveLength(1);
  });

  it("gives the / menu back when the mention typed inside a command is chosen", async () => {
    const m = mountComposer(server());
    await m.type("/plan read @READ");
    expect([m.c.showMentionDropdown.value, m.c.showSlash.value]).toEqual([true, false]);
    await m.c.selectMention(README);
    await nextTick();
    expect(m.inputMessage.value).toBe("/plan read ");
    expect([m.c.showMentionDropdown.value, m.c.showSlash.value]).toEqual([false, true]);
  });

  it("attaches a document or a long file by its place in the sandbox, the long one without reading it", async () => {
    const answer: Answer = (url) =>
      new Response(url.includes("photo") ? new Uint8Array([137, 80, 0, 1]) : "text");
    const m = mountComposer(answer);
    await m.c.selectMention({ path: "img/photo.png", name: "photo.png" });
    await m.c.selectMention({ path: "big.log", name: "big.log", size: 300_000 });
    expect(m.attachedFiles.value).toEqual([
      { name: "img/photo.png", path: "img/photo.png", size: 4, isMention: true },
      { name: "big.log", path: "big.log", size: 300_000, isMention: true },
    ]);
    expect(m.reads("/api/sandbox/download")).toBe(1);
    const without = mountComposer(answer, sessionDeTest(), false);
    await without.c.selectMention({ path: "img/photo.png", name: "photo.png" });
    await without.c.selectMention({ path: "big.log", name: "big.log", size: 300_000 });
    expect(without.toasts).toEqual(["no tool: photo.png"]);
    expect(without.attachedFiles.value).toEqual([{ name: "big.log", content: "text", isMention: true }]);
  });

  it("attaches ten files at most", async () => {
    const m = mountComposer(server());
    m.attachedFiles.value = Array.from({ length: 10 }, (_, i) => ({ name: "f" + i }));
    await m.c.selectMention(README);
    expect(m.toasts).toEqual(["Maximum 10 fichiers joints"]);
  });
});

describe("createComposer: session change", () => {
  /** Composer on a server whose answers name the account the request was sent for. */
  function mountForAccounts(held: Record<string, () => Promise<void>> = {}) {
    const session = sessionDeTest();
    const m = mountComposer(async (url) => {
      const name = session.account?.username ?? "";
      await held[url]?.();
      if (url.startsWith("/api/sandbox/tree"))
        return json({ items: [{ type: "file", path: name + ".md", name: name + ".md" }] });
      if (url === "/api/skills") return json({ skills: [{ name: name + "-skill" }] });
      if (url === "/api/prompts") return json({ items: [{ id: 1, title: name, content: name + " prompt" }] });
      return json({ items: [] });
    }, session);
    return { ...m, session };
  }

  it("the file tree and the catalogue of the former account are neither shown nor reused", async () => {
    const m = mountForAccounts();
    await m.type("@");
    expect(m.paths()).toEqual(["alice.md"]);
    m.c.preloadCatalogue();
    await m.flush();
    expect(m.c.catalogueSkills.value?.map((s) => s.name)).toEqual(["alice-skill"]);
    m.session.end("logout");
    expect(m.paths()).toEqual([]);
    expect(m.c.catalogueSkills.value).toBeNull();
    m.session.open(COMPTE_B);
    const reading = m.type("@");
    expect(m.paths()).toEqual([]);
    await reading;
    expect(m.paths()).toEqual(["bob.md"]);
    expect(m.reads("/api/sandbox/tree")).toBe(2);
  });

  it("prompts: a merged answer partly read under the former account is dropped", async () => {
    let release: () => void = () => undefined;
    const shared = new Promise<void>((ok) => (release = ok));
    const m = mountForAccounts({ "/api/prompts/shared": () => shared });
    m.c.preloadCatalogue();
    await m.flush();
    m.session.end("logout");
    m.session.open(COMPTE_B);
    release();
    await m.flush();
    expect((m.c.cataloguePrompts.value ?? []).map((p) => p.title)).not.toContain("alice");
  });
});

describe("createComposer: attached file that cannot be read", () => {
  const attach = async (answer: () => Response | null): Promise<string[]> => {
    const m = mountComposer((url) =>
      url.startsWith("/api/sandbox/download") ? answer() : json({ items: [] }),
    );
    await m.c.selectMention(README);
    return m.toasts;
  };

  it("a server failure refers to the administrator; a lost network says so", async () => {
    expect(await attach(() => json({ detail: "Traceback (most recent call last)" }, 500))).toEqual([
      "Impossible de lire README.md. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    ]);
    expect(await attach(() => null)).toEqual(["Erreur réseau"]);
  });
});

describe("components of the composer", () => {
  it("MentionMenu: recent and other files apart, choice and hover passed on", async () => {
    const events: unknown[] = [];
    const host = mount(() =>
      h(MentionMenu, {
        open: true,
        query: "",
        files: [
          { path: "a/b.ts", name: "b.ts" },
          { path: "c.md", name: "c.md" },
        ],
        index: 0,
        recents: 1,
        loading: false,
        hasMore: true,
        onChoose: (f: MentionFile) => events.push(["choose", f.path]),
        onHover: (i: number) => events.push(["hover", i]),
      }),
    );
    await nextTick();
    for (const text of ["Récents", "Tous", "Faire défiler"]) expect(host.textContent).toContain(text);
    const rows = host.querySelectorAll<HTMLElement>("li[data-mention-row]");
    expect(rows[0]?.querySelector("i")?.className).toContain("ph-file-ts");
    rows[1]?.dispatchEvent(new MouseEvent("mouseover"));
    rows[1]?.click();
    expect(events).toEqual([
      ["hover", 1],
      ["choose", "c.md"],
    ]);
  });

  it("AttachmentChips and InputArea: removal, text and element published", () => {
    const removed: number[] = [];
    const opened: number[] = [];
    const text = shallowRef("abc");
    let element: HTMLTextAreaElement | null = null;
    const typed: string[] = [];
    const host = mount(() => [
      h(AttachmentChips, {
        files: [{ name: "src/a.py", content: "x\ny", isMention: true }, { name: "notes.txt" }],
        onOpen: (i: number) => opened.push(i),
        onRemove: (i: number) => removed.push(i),
      }),
      h(InputArea, {
        text: text.value,
        placeholder: "Votre message",
        "onUpdate:text": (v: string) => (text.value = v),
        onElement: (el: HTMLTextAreaElement | null) => (element = el),
        onInput: () => typed.push(text.value),
      }),
    ]);
    expect(host.textContent).toContain("2L");
    // A mention opens in the editor; the text of the message has nothing to open.
    for (const chip of host.querySelectorAll<HTMLElement>(".file-chip")) chip.click();
    host.querySelector<HTMLButtonElement>('button[aria-label*="notes.txt"]')?.click();
    expect([opened, removed]).toEqual([[0], [1]]);
    const ta = host.querySelector("textarea") as HTMLTextAreaElement;
    expect(element).toBe(ta);
    expect(ta.placeholder).toBe("Votre message");
    ta.value = "abcd";
    ta.dispatchEvent(new Event("input"));
    expect(typed).toEqual(["abcd"]);
    expect(ta.style.minHeight).toBe("40px");
  });

  it("InputArea: two lines (60 px) at least on the new chat page, one line afterwards", async () => {
    const newChat = shallowRef(true);
    const host = mount(() => h(InputArea, { text: "", placeholder: "", newChat: newChat.value }));
    const ta = host.querySelector("textarea") as HTMLTextAreaElement;
    expect(ta.style.minHeight).toBe("60px");
    ta.style.height = "60px";
    newChat.value = false;
    await nextTick();
    expect(ta.style.minHeight).toBe("40px");
    expect(ta.style.height).toBe("");
  });
});
