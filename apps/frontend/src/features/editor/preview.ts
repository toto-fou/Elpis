// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/preview.ts — editor web preview: a file (signed URL token) or a server of the sandbox (page `/webview` of Elpis), free URL input, live refresh while typing. */
import { log } from "../../platform/log";
import { computed, ref } from "vue";
import { schemaReponseJetonApercu, webServersReplySchema } from "@elpis/contracts";

import type { SessionManager } from "../auth/session";
import type { ShownView } from "../web-preview/wrapper";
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
const DEFAULT_PORT = 8080;

type PreviewWidth = "full" | "tablet" | "phone";
const WIDTHS: readonly PreviewWidth[] = ["full", "tablet", "phone"];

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
  const previewPort = ref(DEFAULT_PORT);
  const previewServerPath = ref("/");
  const previewServerUrl = ref(`localhost:${DEFAULT_PORT}/`);
  const previewServerHostWarn = ref("");
  const previewLive = ref(false);
  const previewWidth = ref<PreviewWidth>("full");
  const previewServers = ref<{ port: number; name: string }[]>([]);
  const previewRestricted = ref(false);
  const serverSrc = ref("");
  /** Page of Elpis around the server's own, whose address follows it. */
  let shown: Window | null = null;
  /** The person typed or picked an address: a server found running no longer replaces it. */
  let addressChosen = false;
  let opening = 0;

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
    if (state.generation === previous.generation) return;
    forgetToken();
    opening++;
    serverSrc.value = "";
    previewServers.value = [];
    addressChosen = false;
    previewServerHostWarn.value = "";
    setAddress(DEFAULT_PORT, "/");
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

  async function refreshServers(): Promise<void> {
    const r = await deps.http.request("/api/sandbox/web-servers", {}, { schema: webServersReplySchema });
    if (r.type === "ok") previewServers.value = r.value.servers;
  }

  async function openServer(): Promise<void> {
    const turn = ++opening;
    serverSrc.value = "";
    shown = null;
    const listed = refreshServers();
    if (!addressChosen) {
      await listed;
      if (turn !== opening) return;
      const first = previewServers.value[0];
      if (first && !previewServers.value.some((s) => s.port === previewPort.value))
        setAddress(first.port, "/");
    }
    const query = new URLSearchParams({ port: String(previewPort.value), path: previewServerPath.value });
    serverSrc.value = `/webview?${query}`;
    previewKey.value++;
  }

  /** The page around the server says whether its network is restricted; a blank page, or one that says the session is over, has no view. */
  function serverShown(event: Event): void {
    const { contentWindow, contentDocument } = event.target as HTMLIFrameElement;
    const view = contentDocument?.body.dataset["view"];
    shown = view === undefined ? null : contentWindow;
    previewRestricted.value = view !== undefined && (JSON.parse(view) as ShownView).isRestricted;
  }

  const addressOf = (port: number, path: string): string => `localhost:${port}${path}`;
  function setAddress(port: number, path: string): void {
    previewPort.value = port;
    previewServerPath.value = path;
    previewServerUrl.value = addressOf(port, path);
  }

  /** The field follows the page, as in a browser, unless another address is being typed in it. */
  function serverPageShown(path: string): void {
    const port = previewPort.value;
    const isFollowed = previewServerUrl.value === addressOf(port, previewServerPath.value);
    previewServerPath.value = path;
    if (isFollowed) previewServerUrl.value = addressOf(port, path);
  }

  function choosePreviewServer(port: number): void {
    addressChosen = true;
    previewServerHostWarn.value = "";
    setAddress(port, "/");
    void openServer();
  }

  function cyclePreviewWidth(): void {
    previewWidth.value = WIDTHS[(WIDTHS.indexOf(previewWidth.value) + 1) % WIDTHS.length] ?? "full";
  }

  const previewSrc = computed(() => {
    if (previewSource.value === "server") return serverSrc.value || "about:blank";
    const token = previewToken.value;
    if (!token) {
      void _ensurePreviewToken();
      return "about:blank";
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

  /** After a save: a file is shown again; a development server updates its page itself, without losing its state. */
  function refreshPreview(): void {
    if (previewSource.value === "server") return;
    void _ensurePreviewToken().then(() => {
      previewKey.value++;
    });
  }

  function readAddress(): boolean {
    const before = previewServerPath.value + previewPort.value;
    const t = parseServerUrl(previewServerUrl.value);
    previewServerHostWarn.value = LOCAL_HOSTS.includes(t.host.toLowerCase()) ? "" : t.host;
    setAddress(t.port ?? previewPort.value, t.path.startsWith("/") ? t.path : "/" + t.path);
    return previewServerPath.value + previewPort.value !== before;
  }

  /** Commits the input (Enter, focus loss): never on each keystroke, and an address left as it was keeps its page. */
  function commitPreviewServerUrl(): void {
    if (!readAddress()) return;
    addressChosen = true;
    void openServer();
  }

  function reloadPreview(): void {
    if (previewSource.value !== "server") return refreshPreview();
    const isTyped = readAddress();
    if (!isTyped && shown !== null) return shown.location.reload();
    addressChosen ||= isTyped;
    void openServer();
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
      // A server's tab starts with a copy of what its page keeps, then forgets the one it comes from.
      if (previewSource.value === "server") window.open(shown?.location.href ?? serverSrc.value);
      else window.open(previewSrc.value, "_blank", "noopener");
    } catch (err) {
      log.debug("[editor] window open failed:", err);
    }
  }

  return {
    previewPath,
    previewKey,
    previewSource,
    previewPort,
    previewServerUrl,
    previewServerHostWarn,
    previewToken,
    previewSrc,
    previewLive,
    previewWidth,
    previewServers,
    previewRestricted,
    openPreviewServer: openServer,
    previewServerShown: serverShown,
    previewServerPageShown: serverPageShown,
    choosePreviewServer,
    cyclePreviewWidth,
    commitPreviewServerUrl,
    reloadPreview,
    refreshPreview,
    _ensurePreviewToken,
    _schedulePreviewLive,
    _cancelPreviewLive,
    togglePreviewLive,
    openPreviewInNewTab,
  };
}
