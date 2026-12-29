// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/chat-sidebar.test.ts — sidebar of the chat: brand, pages, menus (more pages, account), conversations (open, running, to check, searched), folded, away or a drawer; a change renders only what shows it. */
import { nextTick } from "vue";
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import ChatSidebar from "../../../src/components/chat/page/ChatSidebar.vue";
import { roleLabel } from "../../../src/features/chat/page/account";
import { BAR_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { slideRail } from "../../../src/features/common/glide";
import { PROJECTS_KEY } from "../../../src/features/projects/projects";
import { closeOpenLayer } from "../../../src/utils/layers";
import {
  appelsDe as callsTo,
  barre as sidebarState,
  demonter as unmount,
  etat as state,
  monter as mount,
  noms as called,
} from "./montage";

vi.mock("../../../src/features/common/glide", async (original) => ({
  ...(await original<object>()),
  slideRail: vi.fn(),
}));

afterEach(() => {
  unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(slideRail).mockClear();
});

const key = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;
const text = (e: Element | null | undefined): string => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
const texts = (list: Iterable<Element>): string[] => [...list].map(text);
const press = (el: Element, k: string): boolean =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));

/** Sidebar on a test state; `q` and `all` read it. */
function open(extra: Record<string, unknown> = {}, projects?: object) {
  const b = sidebarState(extra) as Record<string, unknown>;
  const host = mount(ChatSidebar, [
    [key(BAR_DOMAIN_KEY), b],
    ...(projects ? [[key(PROJECTS_KEY), projects] as [InjectionKey<object>, object]] : []),
  ]);
  const q = <T extends HTMLElement>(s: string): T => host.querySelector(s) as T;
  const all = <T extends HTMLElement>(s: string): T[] => [...host.querySelectorAll<T>(s)];
  const set = async (values: Record<string, unknown>): Promise<void> => {
    Object.assign(b, values);
    await nextTick();
    await nextTick();
  };
  return { b, host, q, all, set };
}
/** Opens a menu of the sidebar and returns its entries, 2 ms later: Vue drops a click in the millisecond its listener was set. */
async function openMenu(host: Element, trigger: HTMLElement, key?: string): Promise<HTMLElement[]> {
  if (key) press(trigger, key);
  else trigger.click();
  await new Promise((r) => setTimeout(() => setTimeout(r, 2)));
  return [...host.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
}

describe("brand and pages", () => {
  it("one emblem: the application's logo, or the mascot of the skin when none was uploaded", () => {
    const uploaded = "/api/app-logo?v=0123456789abcdef";
    for (const [appLogo, mascot, logos] of [
      [uploaded, null, [uploaded]],
      [uploaded, "kiki", [uploaded]],
      ["/static/elpis-256.png", null, ["/static/elpis-256.png"]],
      ["/static/elpis-256.png", "kiki", []],
    ] as const) {
      const { all } = open({ appLogo, currentSkin: { mascot } });
      expect(all("aside img").map((i) => i.getAttribute("src"))).toEqual(logos);
      expect(all(".elpis-kiki-logo")).toHaveLength(logos.length ? 0 : 1);
      unmount();
    }
  });

  it("MCP and Sandbox say whether they are open; the page shown is the current one", async () => {
    const { q, set } = open({ settings: { enable_mcp: true, enable_editor: true } });
    const states = (): (string | null)[] =>
      ["MCP", "Sandbox"].map((t) => q(`nav button[title^="${t}"]`).getAttribute("aria-pressed"));
    expect(states()).toEqual(["false", "false"]);
    await set({ showMcpPanel: true, showEditor: true });
    expect(states()).toEqual(["true", "true"]);
    expect(q('button[title="MCP — activés"]')).not.toBeNull();
    expect(q('button[title="Sandbox — ouvert"]')).not.toBeNull();
    await set({ currentView: "routines" });
    expect(q("nav [aria-current]").title).toBe("Routines");
    q('button[title="MCP — activés"]').click();
    expect(callsTo("togglePanel")).toEqual([["mcp"]]);
    await nextTick();
    expect(q("nav [aria-current]")).toBeNull();
  });
});

describe("more pages", () => {
  const rights = { imageAvailable: true, features: { agents: true } };

  it("Studio and Agents according to rights; nothing at all without either", async () => {
    for (const [extra, labels] of [
      [rights, ["Studio", "Agents"]],
      [{ imageAvailable: true }, ["Studio"]],
      [{ features: { agents: true } }, ["Agents"]],
    ] as const) {
      const { host, q } = open(extra);
      expect(q("[data-menu-plus]").title).toBe(`Plus — ${labels.join(", ")}`);
      expect(texts(await openMenu(host, q("[data-menu-plus]")))).toEqual(labels);
      unmount();
    }
    expect(open().q("[data-menu-plus]")).toBeNull();
  });

  it("the page shown is marked on the button and in the menu", async () => {
    const { host, q, set } = open({ ...rights, currentView: "agents" });
    expect(q("[data-menu-plus]").getAttribute("aria-current")).toBe("page");
    expect(text(q("[data-menu-plus-actif]"))).toBe("Agents");
    const entries = await openMenu(host, q("[data-menu-plus]"));
    expect(entries.map((e) => e.getAttribute("aria-current"))).toEqual([null, "page"]);
    await set({ currentView: "chat" });
    expect(q("[data-menu-plus]").hasAttribute("aria-current")).toBe(false);
  });

  it("its first entry faces its button, and follows it while the pages scroll", async () => {
    const { host, q } = open(rights);
    let top = 216;
    q("[data-menu-plus]").getBoundingClientRect = () => ({ top }) as DOMRect;
    await openMenu(host, q("[data-menu-plus]"));
    expect(q('[role="menu"]').style.top).toBe("209px");
    top = 176;
    q(".chat-history-scroll").dispatchEvent(new Event("scroll"));
    await nextTick();
    expect(q('[role="menu"]').style.top).toBe("169px");
  });

  it("arrows open it and move in it; an entry, Escape, the left arrow, a press or the focus elsewhere closes it", async () => {
    const { host, q } = open(rights);
    const button = q("[data-menu-plus]");
    const closed = async (): Promise<void> => {
      expect(document.activeElement).toBe(button);
      await nextTick();
      expect(button.getAttribute("aria-expanded")).toBe("false");
    };
    const entries = await openMenu(host, button, "ArrowDown");
    expect(document.activeElement).toBe(entries[0]);
    press(entries[0]!, "ArrowUp");
    expect(document.activeElement).toBe(entries[1]);
    entries[1]!.click();
    expect(called()).toEqual(["openAgentsPage"]);
    await closed();

    await openMenu(host, button);
    expect(closeOpenLayer()).toBe(true);
    await closed();
    expect(closeOpenLayer()).toBe(false);

    const [first] = await openMenu(host, button);
    press(first!, "ArrowLeft");
    await closed();

    await openMenu(host, button);
    q(".elpis-rail-new").focus();
    await nextTick();
    expect(button.getAttribute("aria-expanded")).toBe("false");

    const [entry] = await openMenu(host, button);
    entry!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await nextTick();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await nextTick();
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("account", () => {
  it("roles in words", () => {
    expect([{ is_admin: 1 }, { is_admin: 0, role: "moderator" }, { role: "user" }].map(roleLabel)).toEqual([
      "Administrateur",
      "Modérateur",
      "Utilisateur",
    ]);
  });

  it("the name opens the menu: who, Help, About, Sign out; folded too", async () => {
    for (const showSidebar of [true, false]) {
      const { b, host, q } = open({ showSidebar, user: { username: "alice", is_admin: 1 } });
      const button = q("[data-menu-compte]");
      expect(button.getAttribute("aria-label")).toBe("Compte : alice");
      const entries = await openMenu(host, button);
      expect(texts(entries)).toEqual(["Aide", "Informations", "Se déconnecter"]);
      expect(text(q("[data-compte-identite]"))).toBe("aliceAdministrateur");
      expect(document.activeElement).toBe(entries[0]);
      entries[1]!.click();
      expect(b["showInfoModal"]).toBe(true);
      (await openMenu(host, button))[2]!.click();
      expect(called()).toEqual(["logout"]);
      unmount();
    }
  });

  it("initials, or the picture; Administration for those who have it; unread notifications counted up to 99", async () => {
    const { q, set } = open({ notifUnread: 3 });
    expect(text(q(".elpis-rail-disc"))).toBe("AL");
    expect(q('[title="Administration"]')).toBeNull();
    expect(text(q(".elpis-rail-unread"))).toBe("3");
    await set({ user: { username: "alice", role: "moderator", avatar: "a.png" }, notifUnread: 120 });
    expect(q(".elpis-rail-account img").getAttribute("src")).toBe("/avatars/a.png");
    expect(q('[title="Administration"]')).not.toBeNull();
    expect(text(q(".elpis-rail-unread"))).toBe("99+");
    await set({ notifUnread: 0 });
    expect(q(".elpis-rail-unread")).toBeNull();
  });
});

describe("notifications", () => {
  const failed = {
    id: "n2",
    kind: "routine_failed",
    title: "Veille en échec",
    body: "Hors ligne",
    read_at: null,
  };
  const done = { id: "n1", kind: "routine_done", title: "Veille terminée", read_at: 1 };

  it("rows of the sidebar: the new ones said unread, two buttons each; all read, all cleared, older ones", async () => {
    const { all, set } = open({
      showNotifPanel: true,
      notifications: [failed, done],
      notifHasMore: true,
      isNotifNew: (n: { id: string }) => n.id === failed.id,
      notifIcon: () => "ph-check-circle",
      notifTitle: (n: { title: string }) => n.title,
      notifBody: (n: { body?: string }) => n.body ?? "",
      notifTimeAgo: () => "1 h",
    });
    expect(texts(all(".elpis-notif-pop .elpis-rail-notif > span"))).toEqual([
      "Non lue :1 hVeille en échecHors ligne",
      "1 hVeille terminée",
    ]);
    const titles = all(".elpis-notif-pop .elpis-rail-tool").map((e) => e.title);
    expect(titles).toEqual([
      "Tout marquer comme lu",
      "Effacer toutes les notifications (Annuler possible)",
      "Marquer comme lu",
      "Supprimer",
      "Marquer comme non lu",
      "Supprimer",
    ]);
    for (const e of all(".elpis-notif-pop button")) e.click();
    expect(called()).toEqual([
      "markAllNotifsRead",
      "clearNotifs",
      "openNotifItem",
      "toggleNotifReadState",
      "deleteNotif",
      "openNotifItem",
      "toggleNotifReadState",
      "deleteNotif",
      "loadMoreNotifs",
    ]);
    expect(callsTo("deleteNotif")).toEqual([["n2"], ["n1"]]);
    await set({ notifLoading: true });
    expect(
      all<HTMLButtonElement>(".elpis-notif-pop button:disabled").map((e) => [text(e), e.disabled]),
    ).toEqual([["Chargement…", true]]);
  });

  it("nothing yet, loading, unreadable then tried again: one line, no button to clear", async () => {
    const { q, all, set } = open({ showNotifPanel: true });
    const line = (): string => text(q(".elpis-notif-pop .elpis-rail-note"));
    expect(line()).toBe("Vos routines apparaîtront ici.");
    await set({ notifLoading: true });
    expect(line()).toBe("Chargement…");
    await set({ notifLoading: false, notifError: true });
    expect(line()).toBe("Chargement impossible.");
    expect(texts(all(".elpis-notif-pop button"))).toEqual(["Réessayer"]);
    q(".elpis-notif-pop button").click();
    expect(called()).toEqual(["loadNotifications"]);
  });
});

describe("conversations", () => {
  it("title alone names its row; the one shown, or being opened, is the current one", async () => {
    const { all, set } = open();
    const current = (): string[] =>
      all("[data-chat-open][aria-current=page]").map((r) => r.parentElement!.dataset["chatId"]!);
    expect(texts(all("[data-chat-open]"))).toEqual(["Migration Postgres 16", "Revue PR"]);
    expect(current()).toEqual(["c1"]);
    await set({ openingChat: "c2" });
    expect(current()).toEqual(["c2"]);
    await set({ openingChat: null, currentView: "routines" });
    expect(current()).toEqual([]);
  });

  it("a press starts the reading, the click opens; nothing is read for the one shown nor in a selection", async () => {
    const { all, set } = open();
    const down = (i: number, init: PointerEventInit = {}): boolean =>
      all("[data-chat-open]")[i]!.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          isPrimary: true,
          pointerType: "mouse",
          button: 0,
          ...init,
        }),
      );
    down(1, { button: 2 });
    down(1, { ctrlKey: true });
    down(1, { pointerType: "touch" });
    down(0);
    expect(called()).toEqual([]);
    down(1);
    all("[data-chat-open]")[1]!.click();
    expect(called()).toEqual(["preloadChat", "loadChat"]);
    expect(callsTo("loadChat")).toEqual([["c2"]]);
    await set({ chatSelectMode: true });
    down(1);
    expect(callsTo("preloadChat")).toHaveLength(1);
  });

  it("its menu: right click, no button on the row", () => {
    const { all } = open();
    const row = all("[data-chat-row]")[1]!;
    expect(row.querySelectorAll("a")).toHaveLength(1);
    expect(row.querySelectorAll("button")).toHaveLength(0);
    row
      .querySelector("[data-chat-open]")!
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(callsTo("openContextMenu").map((a) => a.slice(1))).toEqual([
      ["chat", { id: "c2", title: "Revue PR" }],
    ]);
  });

  it("its link: a plain click opens the chat here, a modifier key leaves it to the browser", () => {
    const { all } = open();
    const link = all("[data-chat-open]")[1]!;
    expect(link.getAttribute("href")).toBe("/chat/c2");
    const click = (o: MouseEventInit): boolean =>
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...o }));
    const seen: boolean[] = [];
    const stay = (e: Event): void => {
      seen.push(e.defaultPrevented);
      e.preventDefault();
    };
    window.addEventListener("click", stay);
    click({ ctrlKey: true });
    expect(callsTo("loadChat")).toEqual([]);
    click({});
    window.removeEventListener("click", stay);
    expect(callsTo("loadChat")).toEqual([["c2"]]);
    expect(seen).toEqual([false, true]);
  });

  it("a row stays marked while its menu is open", async () => {
    const { all, set } = open();
    const marked = (): (string | undefined)[] => all("[data-menu]").map((r) => r.dataset["chatId"]);
    expect(marked()).toEqual([]);
    await set({ contextMenu: { isOpen: true, item: { id: "c2" } } });
    expect(marked()).toEqual(["c2"]);
    await set({ contextMenu: { isOpen: false, item: { id: "c2" } } });
    expect(marked()).toEqual([]);
  });

  it("a folder names the project of its conversation", () => {
    const { all } = open(
      {
        chatHistory: [
          { id: "c1", title: "Un", project_id: "p7" },
          { id: "c2", title: "Deux" },
        ],
      },
      state({ projectName: (id: unknown) => (id === "p7" ? "Supervision" : null) }),
    );
    expect(all("[data-row-project]").map((i) => [i.title, i.getAttribute("aria-label")])).toEqual([
      ["Supervision", "Supervision"],
    ]);
  });

  it("selection: rows are checked, the bar counts, the foot acts on them; no menu of a row meanwhile", async () => {
    const { q, all, set } = open();
    q('[title="Sélectionner"]').click();
    expect(called()).toEqual(["toggleChatSelectMode"]);
    await set({ chatSelectMode: true });
    expect(all(".elpis-rail-bulk button").every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    await set({ chatSelected: ["c2"] });
    expect(all("[data-chat-open]").map((r) => r.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    expect(all("[data-chat-row] [aria-haspopup], [aria-current]")).toEqual([]);
    expect(text(q(".elpis-rail-bar"))).toBe("1 sélectionné");
    expect(q('[title="Terminer la sélection"]').getAttribute("aria-pressed")).toBe("true");
    all("[data-chat-open]")[0]!.click();
    expect(callsTo("toggleChatSelect")).toEqual([["c1"]]);
    all(".elpis-rail-bulk button").forEach((b) => b.click());
    expect(called().slice(-2)).toEqual(["bulkArchiveChats", "bulkDeleteChats"]);
    // Everything has gone meanwhile: the selection can still be left.
    await set({ chatHistory: [] });
    expect(q('[title="Terminer la sélection"]')).not.toBeNull();
  });

  it("search: under way, then what was not found; from the folded sidebar, it unfolds first", async () => {
    const { b, q, set } = open({ chatSearch: "rev", searchOpen: true, isSearchingChats: true });
    expect(q(".elpis-rail-find .ph-spinner")).not.toBeNull();
    await set({ isSearchingChats: false });
    expect(q(".ph-spinner")).toBeNull();
    await set({ chatSearch: "zzz", chatHistory: [], isSearchingChats: true });
    expect(text(q(".elpis-rail-note"))).toBe("Recherche…");
    await set({ isSearchingChats: false });
    expect(text(q(".elpis-rail-note"))).toBe("Aucun résultat");
    q('[title="Fermer la recherche"]').click();
    expect(called()).toEqual(["closeChatSearch"]);
    await set({ chatSearch: "", searchOpen: false, showSidebar: false });
    q(".elpis-rail-find").click();
    expect([b["showSidebar"], called().at(-1)]).toEqual([true, "openChatSearch"]);
  });

  it("found in its text: the words around under the title, and the chat opens on them; an archived one says so", async () => {
    const excerpt = ["le ", "préavis", " de trois mois"];
    const { q, all, set } = open({
      chatHistory: [
        { id: "c2", title: "Revue PR" },
        { id: "c3", title: "Bail", archived: true, project_id: 7, excerpt },
      ],
    });
    expect(texts(all("[data-chat-open] > i + span"))).toEqual(["Revue PR", "Bail"]);
    expect(texts(all(".elpis-rail-excerpt"))).toEqual(["le préavis de trois mois"]);
    expect(text(q("mark"))).toBe("préavis");
    expect(all('[data-chat-id="c3"] i').map((i) => [i.className, i.getAttribute("aria-label")])).toEqual([
      ["ph ph-archive", "Archivée"],
    ]);
    all("[data-chat-open]").forEach((row) => row.click());
    expect([callsTo("loadChat"), callsTo("openFound")]).toEqual([[["c2"]], [["c3", "préavis"]]]);
    await set({ chatSelectMode: true });
    all("[data-chat-open]")[1]!.click();
    expect(callsTo("toggleChatSelect")).toEqual([["c3"]]);
  });

  it("none yet: a note in their place, and nothing to select", () => {
    const { q } = open({ chatHistory: [] });
    expect(q(".elpis-rail-note")).not.toBeNull();
    expect(q('[title="Sélectionner"]')).toBeNull();
  });
});

describe("rendering", () => {
  it("a reply that starts or ends, another conversation shown: the rows concerned only", async () => {
    const b = sidebarState({ activeRunIds: ["c1"] }) as Record<string, unknown>;
    const reads = { chatHistory: 0, chatSelectMode: 0 };
    const counted = new Proxy(b, {
      get(target, name, receiver) {
        if (name in reads) reads[name as keyof typeof reads]++;
        return Reflect.get(target, name, receiver) as unknown;
      },
    });
    const host = mount(ChatSidebar, [[key(BAR_DOMAIN_KEY), counted]]);
    const running = (): (string | undefined)[] =>
      [...host.querySelectorAll('.elpis-rail-feather[title="Génération en cours…"]')].map(
        (f) => f.closest<HTMLElement>("[data-chat-row]")?.dataset["chatId"],
      );
    expect(running()).toEqual(["c1"]);
    const before = { ...reads };
    b["activeRunIds"] = ["c1"];
    await nextTick();
    expect(reads).toEqual(before);
    b["activeRunIds"] = ["c2"];
    await nextTick();
    expect(running()).toEqual(["c2"]);
    b["currentChatId"] = "c2";
    await nextTick();
    expect(reads.chatSelectMode).toBeGreaterThan(before.chatSelectMode);
    expect(reads.chatHistory).toBe(before.chatHistory);
  });

  it("skin, settings, brand or unread count: no row's place is read; a change of the history reads them, and keeps its rows", async () => {
    const { q, set } = open();
    const places = vi.spyOn(Element.prototype, "getBoundingClientRect");
    await set({ currentSkin: { mascot: "kiki" } });
    await set({ settings: { enable_mcp: true, enable_editor: true }, brandName: "Atelier" });
    await set({ notifUnread: 4 });
    expect(text(q("header b"))).toBe("Atelier");
    expect(places).not.toHaveBeenCalled();
    const row = q('[data-chat-id="c2"]');
    await set({
      chatHistory: [
        { id: "c2", title: "Revue PR" },
        { id: "c1", title: "Migration Postgres 16" },
      ],
    });
    expect(places).toHaveBeenCalled();
    expect(q("[data-chat-row]")).toBe(row);
  });
});

describe("open, folded, away", () => {
  it("one content for all; the page glides aside each time, out of reach while the editor fills the screen", async () => {
    const { q, set } = open();
    const [rail, content] = [q("aside"), q("aside > div")];
    const moves = (): unknown[] => vi.mocked(slideRail).mock.calls.map(([, entering]) => entering);
    const arrows = (): string => q(".elpis-rail-fold > i").className;
    expect(arrows()).toBe("ph ph-caret-double-left");
    await set({ showSidebar: false });
    expect(arrows()).toBe("ph ph-caret-double-right");
    expect(rail.dataset["folded"]).toBe("");
    expect(q("aside > div")).toBe(content);
    await set({ showSidebar: true });
    expect(rail.hasAttribute("data-folded")).toBe(false);
    await set({ editorFullscreen: true });
    expect(rail.hasAttribute("inert")).toBe(true);
    await set({ editorFullscreen: false });
    expect(rail.hasAttribute("inert")).toBe(false);
    expect(moves()).toEqual([false, true, false, true]);
    expect(vi.mocked(slideRail).mock.calls[0]?.[0]).toBe(rail);
  });

  it("narrow window: a drawer that moves nothing, a veil that closes it, the focus given back", async () => {
    vi.stubGlobal("innerWidth", 800);
    const outside = document.createElement("button");
    document.body.append(outside);
    const { b, q, set } = open({ showSidebar: false });
    expect(q(".elpis-voile-volet").style.display).toBe("none");
    outside.focus();
    await set({ showSidebar: true });
    q("[data-chat-open]").focus();
    q(".elpis-voile-volet").click();
    await nextTick();
    expect(b["showSidebar"]).toBe(false);
    expect(document.activeElement).toBe(outside);
    expect(slideRail).not.toHaveBeenCalled();
  });
});
