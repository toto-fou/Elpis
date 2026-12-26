// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/models/connectors-failure.test.ts — connector lists: one failure notice, nothing kept from a former session. */
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { setupChatModels } from "../../../src/features/chat/models/models";
import { COMPTE_B, clientSurFetch, json, sessionDeTest } from "../../aides";

function mount(
  connectors: () => Promise<Response | null>,
  toasts: string[],
  connecte = true,
  other: (url: string) => Response | Promise<Response> = () => json({ models: [] }),
  session = sessionDeTest(connecte),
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
  const fakeFetch = (url: string): Promise<Response | null> =>
    url === "/api/llm/connectors" ? connectors() : Promise.resolve(other(url));
  const modeles = setupChatModels(
    Vue as never,
    refs as never,
    {
      showToast: (m: string) => void toasts.push(m),
      http: clientSurFetch(fakeFetch, session),
      openConfirm: () => Promise.resolve(true),
    } as never,
  );
  return { modeles, refs, session };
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

  it("takes the stored connector at the first read only: later, it may be the choice of another tab", async () => {
    const { modeles, refs } = mount(
      () => Promise.resolve(json({ connectors: [{ id: 7, enabled: true, default_model: "gpt-x" }] })),
      [],
    );
    refs.selectedModel.value = "qwen";
    await modeles.loadLlmConnectors();
    localStorage.setItem("selected_connector", "7");
    await modeles.loadLlmConnectors();
    localStorage.removeItem("selected_connector");
    expect([refs.selectedConnector.value, refs.selectedModel.value]).toEqual(["", "qwen"]);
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

  it("a connector reported down without a reason is shown as unreachable, in the interface language", async () => {
    const { modeles } = mount(
      () => Promise.resolve(json({ connectors: [{ id: 7, enabled: true, label: "Local" }] })),
      [],
      true,
      (url) => (url === "/api/llm/connectors/7/models" ? json({ ok: false }) : json({ models: [] })),
    );
    await modeles.loadLlmConnectors();
    await vi.waitFor(() => expect(modeles.pickerConnState.value["7"]).toBeDefined());
    expect(modeles.pickerConnState.value["7"]).toMatchObject({ ok: false, error: "injoignable" });
  });

  it("shows nothing when the null answer only means the session ended", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const toasts: string[] = [];
    const { modeles } = mount(() => Promise.resolve(null), toasts, false);
    await modeles.loadLlmConnectors();
    expect(toasts).toEqual([]);
  });
});

describe("model connectors: session change", () => {
  const ALICE = { models: ["alice-model"], statuses: { "alice-model": "loaded" }, can_manage: true };
  const BOB = { models: ["bob-model"], statuses: {}, can_manage: false };
  const oneConnector = (): Promise<Response> =>
    Promise.resolve(json({ shared: [{ id: 7, label: "Local", enabled: true }] }));
  const flush = (): Promise<void> => new Promise((ok) => setTimeout(ok, 0));

  it("another account reads a connector's models again and never sees the former account's", async () => {
    const urls: string[] = [];
    let answer: unknown = ALICE;
    const { modeles, session } = mount(oneConnector, [], true, (url) => {
      urls.push(url);
      return json(answer);
    });
    await modeles.loadLlmConnectors();
    await flush();
    expect(modeles.pickerConnModels.value["7"]).toEqual(["alice-model"]);
    session.end("logout");
    session.open(COMPTE_B);
    expect(modeles.pickerConnModels.value["7"]).toBeUndefined();
    expect(modeles.pickerConnState.value["7"]).toBeUndefined();
    answer = BOB;
    await modeles.loadLlmConnectors();
    await flush();
    expect(urls).toEqual(["/api/llm/connectors/7/models", "/api/llm/connectors/7/models"]);
    expect(modeles.pickerConnModels.value["7"]).toEqual(["bob-model"]);
    expect(modeles.pickerConnState.value["7"]?.canManage).toBe(false);
  });

  it("a read still in flight when the session changes neither blocks nor overwrites the new account's", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((ok) => (release = ok));
    let calls = 0;
    const { modeles, session } = mount(oneConnector, [], true, async () => {
      calls++;
      if (calls === 1) {
        await held;
        return json(ALICE);
      }
      return json(BOB);
    });
    await modeles.loadLlmConnectors();
    session.end("logout");
    session.open(COMPTE_B);
    await modeles.loadLlmConnectors();
    await flush();
    release();
    await flush();
    expect(calls).toBe(2);
    expect(modeles.pickerConnModels.value["7"]).toEqual(["bob-model"]);
    expect(modeles.pickerConnState.value["7"]?.ok).toBe(true);
    expect(modeles.pickerConnLoading.value["7"]).toBe(false);
  });
});
