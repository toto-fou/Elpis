// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/sandbox.test.ts — Settings › Sandbox: state read through the `/api/sandbox/me` contract, generic failure text, disk space and snapshots of the tab. */
import { schemaReponseBacMoi, schemaReponseChoixBac, schemaSessionTerminal } from "@elpis/contracts";
import { computed, nextTick, ref, watch } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createSandbox } from "../../src/features/settings/sandbox";
import { log } from "../../src/platform/log";
import { bacMoi, clientSurFetch, json, sessionDeTest, sessionTerminal, vider } from "../aides";

const FAILURE_TEXT = "Échec. Réessayez, ou demandez à votre administrateur.";
const SNAPSHOT = {
  id: "s1",
  name: "Avant refonte",
  ts: 1_780_000_000,
  duration_sec: 1,
  file_count: 3,
  src_bytes: 10,
  archive_bytes: 2048,
};
const QUOTA = {
  used_mb: 1200,
  quota_mb: 5120,
  pct: 23.4,
  used_bytes: 1_258_291_200,
  quota_bytes: 5_368_709_120,
  remaining_bytes: 4_110_417_920,
};

const CHOIX_EN_ERREUR = {
  ok: true,
  mode: "docker",
  network_profile_id: "isolated",
  bootstrap: { container: { error: "boum", logs: "trace du conteneur" } },
};

const settingsOpen = ref(true);

function monter(
  repondre: (url: string, init?: RequestInit) => Response | Promise<Response>,
  session = sessionDeTest(),
) {
  const toasts: string[] = [];
  const appels: string[] = [];
  const sb = createSandbox(
    { computed, nextTick, ref, watch },
    {
      showToast: (m) => toasts.push(m),
      http: clientSurFetch((url, init) => {
        appels.push((init?.method ?? "GET") + " " + url);
        return Promise.resolve(repondre(url, init));
      }, session),
      openConfirm: () => Promise.resolve(true),
      openPrompt: () => Promise.resolve(null),
    },
    settingsOpen,
  );
  return { sb, toasts, appels };
}

afterEach(() => {
  settingsOpen.value = true;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reglages/sandbox", () => {
  it("les réponses factices des tests suivent le contrat", () => {
    expect(schemaReponseBacMoi.safeParse(bacMoi()).success).toBe(true);
    expect(schemaReponseChoixBac.safeParse(CHOIX_EN_ERREUR).success).toBe(true);
    expect(schemaSessionTerminal.safeParse(sessionTerminal("s1", "Terminal 1")).success).toBe(true);
  });

  it("l'état vient de la réponse validée", async () => {
    const { sb } = monter(() => json(bacMoi()));
    await sb.loadSandboxState();
    expect(sb.sandboxState.value.effective_mode).toBe("docker");
    expect(sb.sandboxState.value.container?.running).toBe(true);
    expect(sb.activeNetProfile.value?.name).toBe("Isolé");
    expect(sb.sandboxStatus.value.tone).toBe("ok");
  });

  it("une réponse hors contrat laisse l'état tel quel et se journalise, sans message en sondage silencieux", async () => {
    const avertir = vi.spyOn(log, "warnThrottled").mockImplementation(() => undefined);
    const { sb } = monter(() => json({ container: { running: true } }));
    await sb.loadSandboxState();
    expect(sb.sandboxState.value).toEqual({});
    expect(sb.sandboxStatus.value.label).toBe("Indisponible");
    expect(avertir).toHaveBeenCalledTimes(1);
    await sb.loadSandboxState({ silent: true });
    expect(sb.sandboxStatus.value.label).toBe("Indisponible");
    expect(avertir).toHaveBeenCalledTimes(2);
  });

  it("a failed bootstrap shows the generic text and logs its cause", async () => {
    vi.useFakeTimers();
    const avertir = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const { sb, toasts, appels } = monter((url, init) =>
      init?.method === "POST" ? json(CHOIX_EN_ERREUR) : json(bacMoi({ exists: false, running: false })),
    );
    const fin = sb.changeSandboxMode();
    await vi.advanceTimersByTimeAsync(3000);
    await fin;
    expect(toasts).toEqual([FAILURE_TEXT]);
    expect(avertir).toHaveBeenCalledWith("[sandbox] transition failed:", new Error("boum"));
    expect(appels.slice(0, 2)).toEqual(["POST /api/sandbox/me", "GET /api/sandbox/me"]);
  });

  it("Settings closed: what runs is said by a toast, a failure at once, then the state is read again", async () => {
    vi.spyOn(log, "warn").mockImplementation(() => undefined);
    settingsOpen.value = false;
    const { sb, toasts, appels } = monter((_url, init) =>
      init?.method === "POST" ? json({ detail: "boum" }, 502) : json(bacMoi()),
    );
    await sb.restartSandboxContainer();
    expect(toasts).toEqual(["Redémarrage…", FAILURE_TEXT]);
    expect(appels).toEqual(["POST /api/sandbox/me/restart", "GET /api/sandbox/me"]);
    expect(sb.transitionState.value.active).toBe(false);
  });

  it("another account: nothing of the previous one stays, and its restart ends without a word", async () => {
    settingsOpen.value = false;
    const session = sessionDeTest();
    let answer: (r: Response) => void = () => undefined;
    const { sb, toasts } = monter(
      (_url, init) => (init?.method === "POST" ? new Promise<Response>((r) => (answer = r)) : json(bacMoi())),
      session,
    );
    await sb.loadSandboxTab();
    const restart = sb.restartSandboxContainer();
    await vider();
    expect(sb.transitionState.value.active).toBe(true);
    session.end("logout");
    expect(sb.sandboxState.value).toEqual({});
    expect(sb.transitionState.value.active).toBe(false);
    answer(json({ ok: true, container: { running: true } }));
    await restart;
    expect(toasts).toEqual(["Redémarrage…"]);
    expect(sb.sandboxStatus.value.label).toBe("Chargement…");
  });

  it("follows a sandbox that gets ready while Settings are open only", async () => {
    vi.useFakeTimers();
    const { sb, appels } = monter(() => json(bacMoi({ pending: "container_starting" })));
    settingsOpen.value = false;
    await sb.loadSandboxState();
    await vi.advanceTimersByTimeAsync(4000);
    expect(appels).toHaveLength(1);
    settingsOpen.value = true;
    await sb.loadSandboxState();
    await vi.advanceTimersByTimeAsync(3100);
    expect(appels).toHaveLength(4);
    settingsOpen.value = false;
    await vi.advanceTimersByTimeAsync(4000);
    expect(appels).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an unreachable daemon reads Indisponible, without the server detail", async () => {
    const { sb } = monter(() =>
      json({ ...bacMoi(), daemon_ok: false, daemon_info: "Cannot connect to the Docker daemon" }),
    );
    await sb.loadSandboxState();
    expect(sb.sandboxStatus.value).toEqual({
      tone: "danger",
      label: "Indisponible",
      detail: "Demandez à votre administrateur.",
      action: null,
    });
  });

  it("the tab loads the state, the disk space and the snapshots", async () => {
    const { sb, appels } = monter((url) =>
      url === "/api/sandbox/quota"
        ? json(QUOTA)
        : url === "/api/sandbox/snapshots"
          ? json({ items: [SNAPSHOT], max: 10, last_restore_incomplete: null })
          : json(bacMoi()),
    );
    await sb.loadSandboxTab();
    expect(appels.sort()).toEqual([
      "GET /api/sandbox/me",
      "GET /api/sandbox/quota",
      "GET /api/sandbox/snapshots",
    ]);
    expect(sb.sandboxSpace.value?.quota_mb).toBe(5120);
    expect(sb.sandboxSnapshots.value?.map((x) => x.id)).toEqual(["s1"]);
    expect(sb.sandboxSnapshotsMax.value).toBe(10);
  });

  it("an off-contract space or snapshot answer hides its row and is logged", async () => {
    const avertir = vi.spyOn(log, "warnThrottled").mockImplementation(() => undefined);
    const { sb } = monter((url) => (url === "/api/sandbox/me" ? json(bacMoi()) : json({})));
    await sb.loadSandboxTab();
    expect(sb.sandboxSpace.value).toBeNull();
    expect(sb.sandboxSnapshots.value).toBeNull();
    expect(avertir).toHaveBeenCalledTimes(2);
  });

  it("deleting a snapshot asks first, then reloads the list", async () => {
    const { sb, toasts, appels } = monter((url, init) =>
      init?.method === "DELETE"
        ? json({ ok: true, id: "s1" })
        : url === "/api/sandbox/quota"
          ? json(QUOTA)
          : json({ items: [], max: 10, last_restore_incomplete: null }),
    );
    await sb.deleteSandboxSnapshot(SNAPSHOT);
    expect(appels[0]).toBe("DELETE /api/sandbox/snapshots/s1");
    expect(toasts).toEqual(["Snapshot supprimé."]);
    expect(sb.sandboxSnapshots.value).toEqual([]);
  });
});
