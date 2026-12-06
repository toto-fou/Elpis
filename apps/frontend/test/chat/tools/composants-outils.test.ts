// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/tools/composants-outils.test.ts — segments d'outils : dropdown, carte détail, console shell échappée et suivie, puce Tâches. */
import { createApp, h, nextTick, shallowRef } from "vue";
import type { App, VNode } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import GroupeOutils from "../../../src/components/chat/tools/GroupeOutils.vue";
import { htmlConsoleShell } from "../../../src/features/chat/tools/format";
import type {
  EtapeOutil,
  GroupeSegment,
  MessageOutils,
  PatchUiMessage,
} from "../../../src/features/chat/tools/types";

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function monter(rendu: () => VNode): HTMLElement {
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: rendu });
  app.mount(hote);
  return hote;
}

function groupe(steps: EtapeOutil[]): GroupeSegment {
  const disp = steps.map((step, flat) => ({ step, flat, shell: step.name === "execute_shell" }));
  const shellRuns = disp.filter((d) => d.shell).map((d) => ({ step: d.step, flat: d.flat }));
  return {
    gi: 0,
    text: "",
    steps,
    disp,
    nTools: steps.length,
    nComp: 0,
    pills: { pills: [{ name: "read_file", count: 2, icon: "ph-eye" }], extraCount: 0 },
    running: steps.some((s) => s.status === "running"),
    shellRuns,
    shellMeta: shellRuns.length
      ? { n: 1, running: false, nFail: 0, title: "ls", chip: "code 0", dot: "is-ok", truncated: false }
      : null,
  };
}

describe("GroupeOutils", () => {
  it("compte les outils, ouvre la carte détail et remonte les actions", async () => {
    const patches: PatchUiMessage[] = [];
    const bascules: [number, number][] = [];
    const msg = shallowRef<MessageOutils>({});
    const grp = groupe([
      { name: "read_file", status: "done", args: { path: "a.txt" }, result: '{"content":"bonjour"}' },
      { name: "read_file", status: "done", args: { path: "b.txt" }, result: '{"error":"absent"}' },
    ]);
    const hote = monter(() =>
      h(GroupeOutils, {
        msg: msg.value,
        idx: 3,
        grp,
        consoleShell: true,
        masquerReflexion: false,
        onUi: (p: PatchUiMessage) => patches.push(p),
        "onBasculer-etape": (f: number, g: number) => bascules.push([f, g]),
      }),
    );
    expect(hote.querySelector("summary")?.textContent).toContain("2 outils");
    expect(hote.querySelector("summary")?.textContent).toContain("×2");
    const pills = hote.querySelectorAll<HTMLButtonElement>("button.group\\/toolbtn");
    expect(pills.length).toBe(2);
    pills[1]?.click();
    expect(bascules).toEqual([[1, 0]]);
    msg.value = { _activeToolStep: 1 };
    await nextTick();
    expect(hote.textContent).toContain("Erreur : absent");
    expect(hote.textContent).not.toContain("appel #");
    expect(hote.textContent).toContain("Résultat");
    const details = hote.querySelector("details") as HTMLDetailsElement;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    expect(patches).toContainEqual({ _segsOpen: { 0: true } });
  });

  it("console shell : sortie échappée, suivie en bas, fermeture remontée", async () => {
    const patches: PatchUiMessage[] = [];
    const etape: EtapeOutil = {
      name: "execute_shell",
      status: "done",
      args: { command: "<img src=x onerror=alert(1)>" },
      shellOut: "\u001b[31mrouge\u001b[0m <script>alert(1)</script>\n",
      shellDone: true,
      shellRc: 2,
    };
    const hote = monter(() =>
      h(GroupeOutils, {
        msg: { _activeToolStep: 0 },
        idx: 1,
        grp: groupe([etape]),
        consoleShell: true,
        masquerReflexion: false,
        onUi: (p: PatchUiMessage) => patches.push(p),
      }),
    );
    const pre = hote.querySelector("[data-shell-live='1-0']");
    expect(pre).not.toBeNull();
    expect(pre?.querySelector("img, script")).toBeNull();
    expect(pre?.textContent).toContain("<script>alert(1)</script>");
    expect(pre?.innerHTML).toContain("sh-rc");
    hote.querySelector<HTMLButtonElement>("button[aria-label='Fermer le terminal']")?.click();
    expect(patches).toContainEqual({ _activeToolStep: null });
  });

  it("cache de la console : même groupe, même chaîne", () => {
    const grp = groupe([{ name: "execute_shell", status: "running", args: { cmd: "ls" }, shellOut: "a" }]);
    const a = htmlConsoleShell(grp);
    expect(htmlConsoleShell(grp)).toBe(a);
    expect(a).toContain("sh-cursor");
  });
});
