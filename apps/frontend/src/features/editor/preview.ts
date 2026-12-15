// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/preview.ts — editor web preview: file or container-server source, free URL input, signed URL token (tied to the session generation), live refresh while typing. */
import { log } from "../../platform/log";
import { computed, ref } from "vue";
import { schemaReponseJetonApercu } from "@elpis/contracts";

import type { SessionManager } from "../auth/session";
import type { HttpClient } from "../../platform/http/client";

interface ServerTarget {
  port: number | null;
  path: string;
  host: string;
}

/** Free input ("http://localhost:5173/app", "8080", "/docs") split; `port` null when the input carries none. */
export function parseServerUrl(raw: unknown): ServerTarget {
  let s = String(raw ?? "").trim();
  if (!s) return { port: null, path: "/", host: "" };
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  if (s.startsWith("/")) return { port: null, path: s, host: "" };
  const slash = s.indexOf("/");
  const authority = slash === -1 ? s : s.slice(0, slash);
  const path = slash === -1 ? "/" : s.slice(slash);
  let host = "";
  let port: string;
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    host = authority.slice(0, end + 1);
    port = authority.slice(end + 1).replace(/^:/, "");
  } else {
    const i = authority.lastIndexOf(":");
    if (i === -1) port = authority;
    else {
      host = authority.slice(0, i);
      port = authority.slice(i + 1);
    }
  }
  if (port && !/^\d+$/.test(port)) {
    if (!host) host = port;
    port = "";
  }
  const n = Number(port);
  return { port: /^\d+$/.test(port) && n >= 1 && n <= 65535 ? n : null, path: path || "/", host };
}

const LOCAL_HOSTS = ["", "localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"];
const LIVE_DELAY_MS = 700;

interface PreviewDeps {
  http: HttpClient;
  activeTab(): string | null;
  splitPreview(): boolean;
  save(opts: { silent: boolean; path: string }): Promise<boolean>;
}

export function setupEditorPreview(session: SessionManager | null, deps: PreviewDeps) {
  const previewPath = ref("index.html");
  const previewKey = ref(0);
  const previewSource = ref<"file" | "server">("file");
  const previewPort = ref(8080);
  const previewServerPath = ref("/");
  const previewServerUrl = ref("localhost:8080/");
  const previewServerHostWarn = ref("");
  const previewLive = ref(false);

  // The token travels in the path (opaque origin of the iframe); it belongs to the generation that obtained it.
  const previewToken = ref("");
  let expiration = 0;
  let tokenGeneration = -1;
  let inFlight: Promise<void> | null = null;
  const generation = (): number => (session ? session.generation : 0);

  function forgetToken(): void {
    previewToken.value = "";
    expiration = 0;
    tokenGeneration = -1;
  }
  session?.onChange((state, previous) => {
    if (state.generation !== previous.generation) forgetToken();
  });

  function _ensurePreviewToken(): Promise<void> {
    if (previewToken.value && tokenGeneration !== generation()) forgetToken();
    if (previewToken.value && expiration - Date.now() / 1000 > 300) return Promise.resolve();
    if (!inFlight) {
      const gen = generation();
      // Token requested silently: a failure is logged by the client; the preview stays empty.
      inFlight = deps.http
        .request("/api/sandbox/preview-token", {}, { schema: schemaReponseJetonApercu })
        .then((r) => {
          if (r.type !== "ok" || !r.value.token || gen !== generation()) return;
          previewToken.value = r.value.token;
          expiration = r.value.expires;
          tokenGeneration = gen;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  const previewSrc = computed(() => {
    const token = previewToken.value;
    if (!token) {
      void _ensurePreviewToken();
      return "about:blank";
    }
    if (previewSource.value === "server") {
      const port = Math.max(1, Math.min(65535, Number(previewPort.value) || 8080));
      let p = String(previewServerPath.value || "/");
      if (!p.startsWith("/")) p = "/" + p;
      return "/api/sandbox/pvs/" + token + "/" + port + p;
    }
    return (
      "/api/sandbox/pv/" +
      token +
      "/" +
      String(previewPath.value || "")
        .split("/")
        .map(encodeURIComponent)
        .join("/")
    );
  });

  function refreshPreview(): void {
    void _ensurePreviewToken().then(() => {
      previewKey.value++;
    });
  }

  /** Commits the input (Enter, focus loss, reload): never on each keystroke. */
  function commitPreviewServerUrl(): void {
    const t = parseServerUrl(previewServerUrl.value);
    if (t.port !== null) previewPort.value = t.port;
    previewServerPath.value = t.path.startsWith("/") ? t.path : "/" + t.path;
    previewServerHostWarn.value = LOCAL_HOSTS.includes(t.host.toLowerCase()) ? "" : t.host;
    previewServerUrl.value = "localhost:" + previewPort.value + previewServerPath.value;
    refreshPreview();
  }

  function reloadPreview(): void {
    if (previewSource.value === "server") commitPreviewServerUrl();
    else refreshPreview();
  }

  let liveTimer: ReturnType<typeof setTimeout> | null = null;
  function _cancelPreviewLive(): void {
    if (liveTimer) clearTimeout(liveTimer);
    liveTimer = null;
  }
  /** Live mode: saves the active file (path fixed at the keystroke), then reloads the preview after a pause. */
  function _schedulePreviewLive(): void {
    if (!previewLive.value || !deps.splitPreview() || previewSource.value !== "file") return;
    const path = deps.activeTab();
    if (!path) return;
    _cancelPreviewLive();
    liveTimer = setTimeout(() => {
      liveTimer = null;
      void deps.save({ silent: true, path }).then((saved) => {
        if (saved) refreshPreview();
        else
          log.warnThrottled(
            "editor:live preview save",
            "[editor] live preview: file not saved, preview not refreshed",
          );
      });
    }, LIVE_DELAY_MS);
  }
  function togglePreviewLive(): void {
    previewLive.value = !previewLive.value;
    if (previewLive.value) _schedulePreviewLive();
    else _cancelPreviewLive();
  }
  function openPreviewInNewTab(): void {
    try {
      window.open(previewSrc.value, "_blank", "noopener");
    } catch (err) {
      log.debug("[editor] window open failed:", err);
    }
  }

  return {
    previewPath,
    previewKey,
    previewSource,
    previewPort,
    previewServerPath,
    previewServerUrl,
    previewServerHostWarn,
    previewToken,
    previewSrc,
    previewLive,
    parsePreviewServerUrl: parseServerUrl,
    commitPreviewServerUrl,
    reloadPreview,
    refreshPreview,
    _ensurePreviewToken,
    _schedulePreviewLive,
    _cancelPreviewLive,
    togglePreviewLive,
    openPreviewInNewTab,
    forgetToken,
  };
}
