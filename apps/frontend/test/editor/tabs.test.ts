// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/tabs.test.ts — onglets de l'éditeur : règles pures (libellé, homonymes, épinglage, glisser-déposer) et composants EditorTabs / TabMenu (événements, observateur libéré au démontage). */
import { createApp, h, nextTick, shallowRef } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import TabMenu from "../../src/components/editor/TabMenu.vue";
import EditorTabs from "../../src/components/editor/EditorTabs.vue";
import { togglePin, moveTab, homonymHints, labelParts, positionMenu } from "../../src/features/editor/tabs";
import type { EditorTab } from "../../src/features/editor/tabs";

const t = (path: string, pinned = false): EditorTab => ({
  path,
  name: path.split("/").pop() ?? path,
  pinned,
});
const paths = (l: EditorTab[] | null): string[] => (l ?? []).map((x) => x.path);

describe("règles des onglets", () => {
  it("libellé en deux parts : extension et quatre caractères gardés", () => {
    expect(labelParts("court.py")).toEqual({ head: "court.py", tail: "" });
    expect(labelParts("rapport_2026_09_19.py")).toEqual({ head: "rapport_2026_0", tail: "9_19.py" });
    expect(labelParts("sansextensionlongue")).toEqual({ head: "sansextensionl", tail: "ongue" });
  });

  it("homonymes : le plus court suffixe de dossier qui les distingue", () => {
    const i = homonymHints([t("a/x/index.js"), t("b/x/index.js"), t("index.js"), t("seul.py")]);
    expect(i).toEqual({ "a/x/index.js": "a/x", "b/x/index.js": "b/x", "index.js": "/" });
  });

  it("épinglage : fin du groupe épinglé, puis début des autres au désépinglage", () => {
    const l = [t("p1", true), t("a"), t("b")];
    expect(paths(togglePin(l, "b"))).toEqual(["p1", "b", "a"]);
    expect(paths(togglePin(l, "p1"))).toEqual(["p1", "a", "b"]);
    expect(togglePin(l, "absent")).toBeNull();
  });

  it("glisser-déposer : derrière une cible située après, borné au groupe d'épinglage", () => {
    const l = [t("p1", true), t("p2", true), t("a"), t("b"), t("c")];
    expect(paths(moveTab(l, "a", "c"))).toEqual(["p1", "p2", "b", "c", "a"]);
    expect(paths(moveTab(l, "c", "a"))).toEqual(["p1", "p2", "c", "a", "b"]);
    expect(paths(moveTab(l, "p1", "c"))).toEqual(["p2", "p1", "a", "b", "c"]);
    expect(paths(moveTab(l, "c", "p1"))).toEqual(["p1", "p2", "c", "a", "b"]);
    expect(moveTab(l, "a", "a")).toBeNull();
  });

  it("menu borné à la fenêtre", () => {
    expect(positionMenu(10, 20, 1000, 800)).toEqual({ x: 10, y: 20 });
    expect(positionMenu(990, 790, 1000, 800)).toEqual({ x: 772, y: 412 });
  });
});

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function mount(render: () => ReturnType<typeof h>): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render });
  app.mount(host);
  return host;
}

describe("EditorTabs", () => {
  it("rend les onglets, émet activation, fermeture, menu et réordonnancement", async () => {
    const tabList = shallowRef([t("a.py"), t("dir/b.py")]);
    const evts: string[] = [];
    const host = mount(() =>
      h(EditorTabs, {
        visible: true,
        tabs: tabList.value,
        active: "a.py",
        dirty: new Set(["dir/b.py"]),
        rightTab: null,
        hints: {},
        hiddenCount: 0,
        overflowOpen: false,
        fileMeta: () => ({ icon: "ph-file", color: "text-slate-400" }),
        onActivate: (p: string) => evts.push("activer:" + p),
        onSwitchTo: (p: string) => evts.push("basculer:" + p),
        onClose: (p: string) => evts.push("fermer:" + p),
        onMenu: (_e: Event, p: string) => evts.push("menu:" + p),
        onReorder: (l: EditorTab[]) => {
          evts.push("ordre:" + paths(l).join(","));
          tabList.value = l;
        },
      }),
    );
    const tabs = host.querySelectorAll<HTMLElement>('[role="tab"]');
    expect(tabs).toHaveLength(2);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(tabs[1]?.querySelector(".bg-amber-400")).not.toBeNull();
    tabs[1]?.click();
    tabs[1]?.querySelector("button")?.click();
    tabs[0]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    tabs[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    tabs[0]?.dispatchEvent(new Event("dragstart", { bubbles: true }));
    tabs[1]?.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
    tabs[1]?.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
    await nextTick();
    expect(evts).toEqual([
      "activer:dir/b.py",
      "fermer:dir/b.py",
      "menu:a.py",
      "basculer:a.py",
      "ordre:dir/b.py,a.py",
    ]);
    expect(host.querySelectorAll('[role="tab"]')[0]?.getAttribute("data-path")).toBe("dir/b.py");
  });

  it("possède son observateur de taille : 50 montages et démontages sans observateur restant", () => {
    let activeOnes = 0;
    class FakeRO {
      constructor(_cb: ResizeObserverCallback) {}
      observe(): void {
        activeOnes++;
      }
      disconnect(): void {
        activeOnes--;
      }
      unobserve(): void {}
    }
    vi.stubGlobal("ResizeObserver", FakeRO);
    for (let i = 0; i < 50; i++) {
      mount(() =>
        h(EditorTabs, {
          visible: true,
          tabs: [t("a.py")],
          active: "a.py",
          dirty: new Set<string>(),
          rightTab: null,
          hints: {},
          hiddenCount: 0,
          overflowOpen: false,
          fileMeta: () => ({ icon: "ph-file", color: "" }),
        }),
      );
      expect(activeOnes).toBe(1);
      app?.unmount();
      app = null;
    }
    expect(activeOnes).toBe(0);
  });
});

describe("TabMenu", () => {
  it("« Fermer » émet la fermeture puis la clôture ; les autres entrées émettent leur action seule", () => {
    const evts: string[] = [];
    const host = mount(() =>
      h(TabMenu, {
        open: true,
        x: 5,
        y: 6,
        path: "a.py",
        tabCount: 1,
        pinned: true,
        viewer: false,
        dirtyCount: 0,
        onDismiss: () => evts.push("clore"),
        onClose: (p: string) => evts.push("fermer:" + p),
        onReveal: (p: string) => evts.push("localiser:" + p),
      }),
    );
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent?.trim().split("\n")[0])).toContain("Désépingler");
    expect(buttons[1]?.disabled).toBe(true);
    buttons[0]?.click();
    buttons.find((b) => b.textContent?.includes("Localiser"))?.click();
    expect(evts).toEqual(["fermer:a.py", "clore", "localiser:a.py"]);
  });
});
