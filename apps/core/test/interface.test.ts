// SPDX-License-Identifier: MIT
/** apps/core/test/interface.test.ts — pages, public configuration, welcome logo, voice and listening host (recording). */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { configFileOf, invalidateConfigCache, overrideConfig } from "@elpis/config";

import { creerApp } from "../src/app";
import { SCRIPT_HABILLAGE } from "@elpis/contracts";
import { CHEMIN_APERCU_CODE, PAGE_APERCU_CODE, POLITIQUE_APERCU_CODE, POLITIQUE_CSP } from "../src/web/pages";
import { hotePourConfig, hoteParDefaut } from "../src/ecoute";
import { configVoix, drapeauxVoix } from "../src/voice/config";
import { journalMuet } from "./aides";

const vectors = JSON.parse(
  readFileSync(new URL("./vecteurs/voix-ecoute.json", import.meta.url), "utf-8"),
) as {
  voix: { section: unknown; config: unknown; drapeaux: [boolean, boolean] }[];
  hotes: (
    { config: Record<string, unknown>; hote: string } | { config: Record<string, unknown>; erreur: string }
  )[];
  fichiers: { cas: string; contenu: string | null; hote: string }[];
};

/** Policy of the chat page: the web preview, on its own port of the same host, may be framed. */
const CHAT_CSP = `${POLITIQUE_CSP}; frame-src 'self' http://localhost:8003; connect-src 'self' http://localhost:8003`;
const dir = mkdtempSync(join(tmpdir(), "elpis-interface-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function withConfig(content: unknown, f: () => Promise<void>): Promise<void> {
  const path = join(dir, `config-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(path, JSON.stringify(content));
  const restore = overrideConfig({ CONFIG_JSON_PATH: path });
  invalidateConfigCache();
  try {
    await f();
  } finally {
    restore();
    invalidateConfigCache();
  }
}

describe("recorded voice configurations and listening hosts", () => {
  it("the voice configuration and its two flags", () => {
    for (const v of vectors.voix) {
      const cfg = configVoix(configFileOf({ voice: v.section }));
      expect(cfg, JSON.stringify(v.section)).toEqual(v.config);
      expect(drapeauxVoix(cfg)).toEqual(v.drapeaux);
    }
  });

  it("the address the console listens on, by configuration", () => {
    for (const h of vectors.hotes) {
      if ("hote" in h) expect(hotePourConfig(h.config), JSON.stringify(h.config)).toBe(h.hote);
      else expect(() => hotePourConfig(h.config), JSON.stringify(h.config)).toThrow(h.erreur);
    }
  });

  it("the default host by file", () => {
    for (const f of vectors.fichiers) {
      const path = join(dir, `${f.cas}.json`);
      if (f.contenu !== null) writeFileSync(path, f.contenu);
      expect(hoteParDefaut(path), f.cas).toBe(f.hote);
    }
  });
});

/** The only executable inline script is the skin's, as is, allowed by its hash in the same response's CSP; data blocks (`type="application/json"`) do not run and the CSP does not cover them. */
function onlySkinInlineScript(html: string, csp: string): void {
  const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
    .filter((m) => !/\bsrc=/.test(m[1]!) && !/\btype="application\/json"/.test(m[1]!))
    .map((m) => m[2]!);
  expect(inline.length).toBeGreaterThan(0);
  const scriptSrc = /(?:^|; )script-src ([^;]*)/.exec(csp)?.[1] ?? "";
  for (const content of inline) {
    expect(content).toBe(SCRIPT_HABILLAGE);
    expect(scriptSrc.split(" ")).toContain(
      `'sha256-${createHash("sha256").update(content).digest("base64")}'`,
    );
  }
}

describe("interface routes", () => {
  it("main: home page without cache, /admin redirects to the derived URL", async () => {
    const app = await creerApp({ mode: "main", journal: journalMuet });
    const home = await app.inject({ method: "GET", url: "/" });
    expect(home.statusCode).toBe(200);
    expect(home.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(home.headers["cache-control"]).toBe("no-cache, no-store, must-revalidate");
    expect(home.headers["pragma"]).toBe("no-cache");
    expect(home.headers["content-security-policy"]).toBe(CHAT_CSP);
    onlySkinInlineScript(home.body, String(home.headers["content-security-policy"]));
    const admin = await app.inject({ method: "GET", url: "/admin", headers: { host: "elpis.lan:8001" } });
    expect(admin.statusCode).toBe(302);
    expect(admin.headers["location"]).toBe("http://elpis.lan:8002/admin");
    const asset = await app.inject({ method: "GET", url: "/static/elpis-32.png" });
    expect([asset.statusCode, asset.headers["content-type"]]).toEqual([200, "image/png"]);
    await app.close();
  });

  it("main: every page of the application has its address, its files asked from the root", async () => {
    const app = await creerApp({ mode: "main", journal: journalMuet });
    const home = await app.inject({ method: "GET", url: "/" });
    for (const url of ["/chat/ab12cd", "/projects", "/projects/5", "/routines", "/studio", "/agents"]) {
      const r = await app.inject({ method: "GET", url });
      expect(r.statusCode, url).toBe(200);
      expect(r.body, url).toBe(home.body);
      expect(r.headers["content-security-policy"], url).toBe(home.headers["content-security-policy"]);
    }
    expect(home.body).not.toMatch(/(?:src|href)="(?:\.\/)?static\//);
    expect((await app.inject({ method: "GET", url: "/chat/a/b" })).statusCode).toBe(404);
  });

  it("admin: the console on /, /admin and /admin/; no welcome logo", async () => {
    const app = await creerApp({ mode: "admin", journal: journalMuet });
    for (const url of ["/", "/admin", "/admin/"]) {
      const r = await app.inject({ method: "GET", url });
      expect(r.statusCode, url).toBe(200);
      expect(r.headers["cache-control"], url).toBe("no-cache, no-store, must-revalidate");
      expect(r.headers["pragma"], url).toBeUndefined();
      expect(r.headers["content-security-policy"], url).toBe(POLITIQUE_CSP);
      onlySkinInlineScript(r.body, String(r.headers["content-security-policy"]));
    }
    expect((await app.inject({ method: "GET", url: "/api/welcome-image" })).statusCode).toBe(404);
    await app.close();
  });

  it("security.csp: report-only reports without blocking, off drops the policy, read again without restart", async () => {
    const common = "frame-ancestors 'self'";
    const app = await creerApp({ mode: "main", journal: journalMuet });
    await withConfig({ security: { csp: "report-only" } }, async () => {
      const r = await app.inject({ method: "GET", url: "/" });
      expect(r.headers["content-security-policy"]).toBe(common);
      expect(r.headers["content-security-policy-report-only"]).toBe(CHAT_CSP);
    });
    await withConfig({ security: { csp: "off" } }, async () => {
      const r = await app.inject({ method: "GET", url: "/" });
      expect(r.headers["content-security-policy"]).toBe(common);
      expect(r.headers["content-security-policy-report-only"]).toBeUndefined();
    });
    expect((await app.inject({ method: "GET", url: "/" })).headers["content-security-policy"]).toBe(CHAT_CSP);
    await app.close();
  });

  it("code block preview: a fixed page with its own policy (sandbox, no network), whatever security.csp says", async () => {
    const app = await creerApp({ mode: "main", journal: journalMuet });
    const check = async (): Promise<void> => {
      const r = await app.inject({ method: "GET", url: CHEMIN_APERCU_CODE });
      expect(r.statusCode).toBe(200);
      expect(r.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(r.headers["content-security-policy"]).toBe(POLITIQUE_APERCU_CODE);
      expect(r.headers["content-security-policy-report-only"]).toBeUndefined();
      expect(r.body).toBe(PAGE_APERCU_CODE);
    };
    await check();
    await withConfig({ security: { csp: "off" } }, check);
    const directives = POLITIQUE_APERCU_CODE.split("; ");
    expect(directives[0]).toBe("sandbox allow-scripts allow-modals allow-popups");
    expect(directives).toContain("default-src 'none'");
    expect(directives).toContain("frame-ancestors 'self'");
    expect(POLITIQUE_APERCU_CODE).not.toMatch(/allow-same-origin|connect-src|https?:|\*/);
    expect(PAGE_APERCU_CODE).toContain("e.source !== parent");
    await app.close();
    const console = await creerApp({ mode: "admin", journal: journalMuet });
    const r = await console.inject({ method: "GET", url: CHEMIN_APERCU_CODE });
    expect([r.statusCode, r.headers["content-security-policy"]]).toEqual([200, POLITIQUE_APERCU_CODE]);
    await console.close();
  });

  it("public configuration: defaults, features, voice, stored logo", async () => {
    const app = await creerApp({ mode: "main", journal: journalMuet });
    const defaults = (await app.inject({ method: "GET", url: "/api/public-config" })).json() as Record<
      string,
      unknown
    >;
    expect(defaults["app_mode"]).toBe("main");
    expect((defaults["welcome"] as Record<string, unknown>)["image_b64"]).toBe("/static/elpis-256.png");
    expect(defaults["features"]).toMatchObject({ office_preview: true, voice_stt: false, voice_tts: false });
    expect(defaults["features"]).not.toHaveProperty("opencode");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
    const config = {
      welcome: { image_b64: `data:image/png;base64,${png}` },
      features: { opencode: true, office_preview: false },
      voice: { enabled: true, stt: { endpoint_url: "http://voix:8090" } },
    };
    await withConfig(config, async () => {
      const r = (await app.inject({ method: "GET", url: "/api/public-config" })).json() as Record<
        string,
        unknown
      >;
      expect((r["welcome"] as Record<string, unknown>)["image_b64"]).toMatch(
        /^\/api\/welcome-image\?v=[0-9a-f]{16}$/,
      );
      expect(r["features"]).toMatchObject({ office_preview: false, voice_stt: true, voice_tts: false });
      expect(r["features"]).not.toHaveProperty("opencode");
      const logo = await app.inject({ method: "GET", url: "/api/welcome-image" });
      expect([logo.statusCode, logo.headers["content-type"], logo.rawPayload.length]).toEqual([
        200,
        "image/png",
        4,
      ]);
      expect(logo.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    });
    await app.close();
  });

  it("application logo (deliberate gap: the assistant's avatar): hashed address, served on main and admin, Elpis' by default", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const mode of ["main", "admin"] as const) {
      const app = await creerApp({ mode, journal: journalMuet });
      const config = async () =>
        (await app.inject({ method: "GET", url: "/api/public-config" })).json<Record<string, unknown>>();
      expect((await config())["app_logo_url"]).toBe("/static/elpis-256.png");
      expect((await app.inject({ method: "GET", url: "/api/app-logo" })).statusCode).toBe(404);
      await withConfig(
        { app_info: { logo_b64: `data:image/png;base64,${png.toString("base64")}` } },
        async () => {
          const url = String((await config())["app_logo_url"]);
          expect(url).toMatch(/^\/api\/app-logo\?v=[0-9a-f]{16}$/);
          const r = await app.inject({ method: "GET", url });
          expect([r.statusCode, r.headers["content-type"], r.rawPayload]).toEqual([200, "image/png", png]);
          expect(r.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
          expect(r.headers["x-content-type-options"]).toBe("nosniff");
          expect(r.headers["content-security-policy"]).toContain("sandbox");
        },
      );
      // A type that is not served (an HTML page in disguise) or an unreadable data URI: Elpis' logo.
      for (const logo of ["data:text/html;base64,PHNjcmlwdD4=", "data:image/png;base64,", "not an image"])
        await withConfig({ app_info: { logo_b64: logo } }, async () => {
          expect((await config())["app_logo_url"], logo).toBe("/static/elpis-256.png");
          expect((await app.inject({ method: "GET", url: "/api/app-logo" })).statusCode, logo).toBe(404);
        });
      await app.close();
    }
  });
});
