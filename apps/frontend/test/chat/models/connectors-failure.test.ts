// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/models/connectors-failure.test.ts — a failing connector list is shown once to the user. */
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { setupChatModels } from "../../../src/features/chat/models/modeles";
import { clientSurFetch, json, sessionDeTest } from "../../aides";

function mount(
  connectors: () => Promise<Response | null>,
  toasts: string[],
  connecte = true,
  other: (url: string) => Response = () => json({ models: [] }),
) {
  const refs = {
    availableModels: ref<string[]>([]),
    selectedModel: ref(""),
    activeModelIds: ref<string[]>([]),
    llmHealth: ref(null),
    isLoadingModel: ref(false),
    showModelProps: ref(false),
    modelPropsData: ref(null),
    modelPropsLoading: ref(false),
    showModelManager: ref(false),
    selectedConnector: ref(""),
    selectedEngineMeta: ref({ key: "builtin", llamacpp: true, loaded: [] }),
  };
  const fetchAuth = (url: string): Promise<Response | null> =>
    url === "/api/llm/connectors" ? connectors() : Promise.resolve(other(url));
  const modeles = setupChatModels(
    Vue as never,
    refs as never,
    {
      showToast: (m: string) => void toasts.push(m),
      http: clientSurFetch(fetchAuth, sessionDeTest(connecte)),
      openConfirm: () => Promise.resolve(true),
    } as never,
  );
  return { modeles, refs };
}

describe("model connectors failure", () => {
  it("shows one message for a refused or failed read, again after a success", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const toasts: string[] = [];
    const answers = [
      () => Promise.resolve(json({}, 500)),
      () => Promise.resolve(null),
      () => Promise.resolve(json({ connectors: [] })),
      () => Promise.resolve(json({}, 500)),
    ];
    let n = 0;
    const { modeles } = mount(() => (answers[n++] as () => Promise<Response>)(), toasts);
    for (let i = 0; i < 4; i++) await modeles.loadLlmConnectors();
    expect(toasts.filter((t) => t.includes("La liste des modèles n'a pas pu être chargée"))).toHaveLength(2);
  });

  it("unloading a model through a connector that fails says unloading, not loading", async () => {
    const toasts: string[] = [];
    const { modeles } = mount(
      () => Promise.resolve(json({ connectors: [] })),
      toasts,
      true,
      (url) => (url === "/api/llm/models/unload" ? json({ detail: "trace" }, 500) : json({ models: [] })),
    );
    modeles.pickerConnState.value = {
      "7": { ok: true, at: Date.now(), error: "", router: false, statuses: { m: "loaded" }, canManage: true },
    };
    await modeles.toggleConnModel({ id: 7, label: "Local" } as never, "m");
    expect(toasts).toEqual([
      "Le déchargement du modèle a échoué. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    ]);
  });

  it("shows nothing when the null answer only means the session ended", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const toasts: string[] = [];
    const { modeles } = mount(() => Promise.resolve(null), toasts, false);
    await modeles.loadLlmConnectors();
    expect(toasts).toEqual([]);
  });
});
