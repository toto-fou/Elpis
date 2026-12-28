// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/preview.test.ts — web preview: free typing of the server URL, servers of the sandbox, iframe URL, token tied to the session generation (forgotten at the end, late reply ignored), live mode on a frozen path. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { parseServerUrl, setupEditorPreview } from "../../src/features/editor/preview";
import { HttpClient } from "../../src/platform/http/client";
import { COMPTE_A, COMPTE_B, fetchManuel, json } from "../aides";

describe("saisie de l'URL du serveur (cas de l'ancien preview-url-unit.mjs)", () => {
  it.each([
    ["8080", { port: 8080, path: "/", host: "" }],
    ["  3000  ", { port: 3000, path: "/", host: "" }],
    ["localhost:8080", { port: 8080, path: "/", host: "localhost" }],
    ["localhost:8080/", { port: 8080, path: "/", host: "localhost" }],
    ["127.0.0.1:5000/api", { port: 5000, path: "/api", host: "127.0.0.1" }],
    ["0.0.0.0:8000/docs", { port: 8000, path: "/docs", host: "0.0.0.0" }],
    ["http://localhost:5173/app", { port: 5173, path: "/app", host: "localhost" }],
    ["https://localhost:8443/x", { port: 8443, path: "/x", host: "localhost" }],
    ["http://localhost:8000/docs?debug=1&v=2", { port: 8000, path: "/docs?debug=1&v=2", host: "localhost" }],
    ["/docs", { port: null, path: "/docs", host: "" }],
    ["", { port: null, path: "/", host: "" }],
    ["   ", { port: null, path: "/", host: "" }],
    ["localhost", { port: null, path: "/", host: "localhost" }],
    ["http://localhost/x", { port: null, path: "/x", host: "localhost" }],
    ["[::1]:8080/x", { port: 8080, path: "/x", host: "[::1]" }],
    ["http://[::1]:9000", { port: 9000, path: "/", host: "[::1]" }],
    ["0", { port: null, path: "/", host: "" }],
    ["70000", { port: null, path: "/", host: "" }],
    ["localhost:99999/x", { port: null, path: "/x", host: "localhost" }],
    ["http://example.com:8080/x", { port: 8080, path: "/x", host: "example.com" }],
  ])("%s", (raw, expected) => {
    expect(parseServerUrl(raw)).toEqual(expected);
  });
});

function world() {
  const session = new SessionManager();
  session.open(COMPTE_A);
  const f = fetchManuel();
  const records: string[] = [];
  let active: string | null = "index.html";
  const a = setupEditorPreview(session, {
    http: new HttpClient(session, f.fetch),
    activeTab: () => active,
    splitPreview: () => true,
    save: (o) => {
      records.push(o.path);
      return Promise.resolve(true);
    },
  });
  return {
    session,
    f,
    a,
    records,
    activate: (p: string) => {
      active = p;
    },
  };
}

describe("jeton et URL de l'aperçu", () => {
  it("URL d'un fichier : elle porte le jeton", async () => {
    const m = world();
    expect(m.a.previewSrc.value).toBe("about:blank");
    m.f.appels[0]?.repondre(json({ token: "T1", expires: Math.floor(Date.now() / 1000) + 3600 }));
    await vi.waitFor(() => expect(m.a.previewSrc.value).toBe("/api/sandbox/pv/T1/index.html"));
    m.a.previewPath.value = "dossier/une page.html";
    expect(m.a.previewSrc.value).toBe("/api/sandbox/pv/T1/dossier/une%20page.html");
  });

  it("fin de session : le jeton est oublié ; une réponse partie avant la fin n'est jamais adoptée", async () => {
    const m = world();
    void m.a.previewSrc.value;
    m.f.appels[0]?.repondre(json({ token: "TA", expires: Math.floor(Date.now() / 1000) + 3600 }));
    await vi.waitFor(() => expect(m.a.previewToken.value).toBe("TA"));
    m.session.end("logout");
    expect(m.a.previewToken.value).toBe("");
    const late = m.a._ensurePreviewToken();
    m.session.open(COMPTE_B);
    m.f.appels[1]?.repondre(json({ token: "TA-tardif", expires: Math.floor(Date.now() / 1000) + 3600 }));
    await late;
    expect(m.a.previewToken.value).toBe("");
    expect(m.a.previewSrc.value).toBe("about:blank");
  });

  it("jeton proche de l'expiration : renouvelé ; un seul appel pour des demandes concurrentes", async () => {
    const m = world();
    const p1 = m.a._ensurePreviewToken();
    const p2 = m.a._ensurePreviewToken();
    expect(m.f.appels).toHaveLength(1);
    m.f.appels[0]?.repondre(json({ token: "court", expires: Math.floor(Date.now() / 1000) + 60 }));
    await Promise.all([p1, p2]);
    void m.a._ensurePreviewToken();
    expect(m.f.appels).toHaveLength(2);
  });
});

describe("server of the sandbox", () => {
  const servers = (...ports: number[]) => json({ servers: ports.map((port) => ({ port, name: "node" })) });
  const pageOf = (port: number, path = "/") =>
    `/webview?${new URLSearchParams({ port: String(port), path })}`;
  function serverWorld() {
    const m = world();
    m.a.previewSource.value = "server";
    return m;
  }
  const frameOf = (view: string | undefined, href = "") => {
    const contentDocument = view === undefined ? null : { body: { dataset: { view } } };
    return { target: { contentDocument, contentWindow: { location: { href } } } } as unknown as Event;
  };

  it("takes a running server when no address was chosen, and shows it in the page of Elpis", async () => {
    const m = serverWorld();
    void m.a.openPreviewServer();
    expect(m.a.previewSrc.value).toBe("about:blank");
    m.f.appels[0]?.repondre(servers(5173));
    await vi.waitFor(() => expect(m.a.previewSrc.value).toBe(pageOf(5173)));
    expect(m.a.previewServerUrl.value).toBe("localhost:5173/");
  });

  it("a typed address is kept, a foreign host is said; a save leaves the page alone", () => {
    const m = serverWorld();
    m.a.previewServerUrl.value = "http://exemple.fr:3000/app?a=1";
    m.a.commitPreviewServerUrl();
    expect([m.a.previewServerUrl.value, m.a.previewServerHostWarn.value]).toEqual([
      "localhost:3000/app?a=1",
      "exemple.fr",
    ]);
    expect(m.a.previewSrc.value).toBe(pageOf(3000, "/app?a=1"));
    const shown = m.a.previewKey.value;
    m.a.commitPreviewServerUrl();
    m.a.refreshPreview();
    expect(m.a.previewKey.value).toBe(shown);
    m.a.reloadPreview();
    expect(m.a.previewKey.value).toBe(shown + 1);
  });

  it("says a restricted network as the page around the server knows it; a tab opens on the page shown", () => {
    const m = serverWorld();
    const opened = vi.fn();
    vi.stubGlobal("open", opened);
    m.a.choosePreviewServer(3000);
    m.a.previewServerShown(
      frameOf('{"isRestricted":true}', "https://elpis.lan/webview?port=3000&path=%2Fcart"),
    );
    expect(m.a.previewRestricted.value).toBe(true);
    m.a.openPreviewInNewTab();
    expect(opened.mock.calls).toEqual([["https://elpis.lan/webview?port=3000&path=%2Fcart"]]);
    // Not there yet, or a page that says the session is over.
    m.a.previewServerShown(frameOf(undefined, "about:blank"));
    m.a.openPreviewInNewTab();
    expect([m.a.previewRestricted.value, opened.mock.lastCall]).toEqual([false, [pageOf(3000)]]);
    vi.unstubAllGlobals();
  });

  it("the address follows the page shown, which Reload keeps; an address being typed is left, then opened", () => {
    const m = serverWorld();
    m.a.choosePreviewServer(3000);
    void m.a.openPreviewServer();
    const reload = vi.fn();
    const contentDocument = { body: { dataset: { view: '{"isRestricted":false}' } } };
    m.a.previewServerShown({
      target: { contentDocument, contentWindow: { location: { reload } } },
    } as unknown as Event);
    const shown = m.a.previewKey.value;
    m.a.previewServerPageShown("/cart");
    expect(m.a.previewServerUrl.value).toBe("localhost:3000/cart");
    m.a.reloadPreview();
    expect([reload.mock.calls.length, m.a.previewKey.value]).toEqual([1, shown]);
    m.a.previewServerUrl.value = "localhost:3000/ord";
    m.a.previewServerPageShown("/cart?step=2");
    expect(m.a.previewServerUrl.value).toBe("localhost:3000/ord");
    m.a.reloadPreview();
    expect([reload.mock.calls.length, m.a.previewSrc.value]).toEqual([1, pageOf(3000, "/ord")]);
  });

  it("two servers picked in a row: the last one is shown", async () => {
    const m = serverWorld();
    void m.a.openPreviewServer();
    m.a.choosePreviewServer(4000);
    m.f.appels[0]?.repondre(servers(5173));
    await new Promise((done) => setTimeout(done, 5));
    expect([m.a.previewSrc.value, m.a.previewServerUrl.value]).toEqual([pageOf(4000), "localhost:4000/"]);
  });

  it("another account: nothing of the previous one is left", async () => {
    const m = serverWorld();
    void m.a.openPreviewServer();
    m.f.appels[0]?.repondre(servers(5173));
    await vi.waitFor(() => expect(m.a.previewSrc.value).toBe(pageOf(5173)));
    m.session.end("logout");
    m.session.open(COMPTE_B);
    expect([m.a.previewServerUrl.value, m.a.previewSrc.value, m.a.previewServers.value]).toEqual([
      "localhost:8080/",
      "about:blank",
      [],
    ]);
  });
});

describe("mode live", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("enregistre le fichier actif au moment de la frappe, même après un changement d'onglet, puis recharge", async () => {
    const m = world();
    m.a.togglePreviewLive();
    m.a._schedulePreviewLive();
    m.activate("autre.html");
    await vi.advanceTimersByTimeAsync(700);
    expect(m.records).toEqual(["index.html"]);
    m.a.togglePreviewLive();
    m.a._schedulePreviewLive();
    await vi.advanceTimersByTimeAsync(700);
    expect(m.records).toEqual(["index.html"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
