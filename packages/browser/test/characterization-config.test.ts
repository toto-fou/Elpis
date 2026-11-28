// SPDX-License-Identifier: MIT
/** packages/browser/test/characterization-config.test.ts — how the package reads its config.json keys (url allowlist, AX site aliases, AX dedup) and its environment variables (result budget, timeout, injection signal); one table per key, form to outcome. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { adresseIpOuNul } from "@elpis/common";
import type { AdresseIp } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeUrl } from "../src/ax";
import { budgetResultat, ClientNavigateur } from "../src/client";
import { jugeRelaisBac } from "../src/url";

let folder = "";
let restore: (() => void) | null = null;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "elpis-browser-config-"));
});
afterEach(() => {
  restore?.();
  restore = null;
  invalidateConfigCache();
  rmSync(folder, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

/** Points the config at a file holding `text` (any JSON text) and drops the cached view. */
function useConfig(text: string): void {
  const file = join(folder, "config.json");
  writeFileSync(file, text);
  restore?.();
  restore = surchargerConfig({ CONFIG_JSON_PATH: file });
  invalidateConfigCache();
}

const HOST = {
  adresses: ["192.168.50.5"].map((a) => adresseIpOuNul(a)).filter((a): a is AdresseIp => a !== null),
  reseaux: [],
};
const NAMES: Record<string, string[]> = {
  "example.org": ["93.184.216.34"],
  "lan.example": ["10.0.0.7"],
  "intranet.lan": ["10.0.0.8"],
};
const resolve = async (name: string): Promise<string[]> => {
  const found = NAMES[name];
  if (found === undefined) throw new Error(`getaddrinfo ENOTFOUND ${name}`);
  return found;
};

/** Verdicts of an open profile for a public host, a listed host, an unlisted local host and a local network host, with the allowlist read from the file. */
async function verdicts(): Promise<Record<string, boolean>> {
  const judge = jugeRelaisBac(
    () => ({ id: "web", mode: "bridge", ips: [], domains: [], ports: [] }) as never,
    {
      hote: HOST,
      resoudre: resolve,
    },
  );
  const out: Record<string, boolean> = {};
  for (const name of Object.keys(NAMES)) out[name] = (await judge(name, 443)).ok;
  return out;
}

const OPEN = { "example.org": true, "lan.example": true, "intranet.lan": true };
const ONLY_INTRANET = { "example.org": true, "lan.example": false, "intranet.lan": true };
const NO_LOCAL = { "example.org": true, "lan.example": false, "intranet.lan": false };

describe("browser.url_allowlist", () => {
  const FORMS: [string, string, Record<string, boolean>][] = [
    ["absent", `{}`, OPEN],
    ["section absent", `{"browser": {}}`, OPEN],
    ["empty list", `{"browser": {"url_allowlist": []}}`, OPEN],
    ["null", `{"browser": {"url_allowlist": null}}`, OPEN],
    ["empty text", `{"browser": {"url_allowlist": ""}}`, OPEN],
    ["blank text", `{"browser": {"url_allowlist": "   "}}`, OPEN],
    ["false", `{"browser": {"url_allowlist": false}}`, NO_LOCAL],
    ["zero", `{"browser": {"url_allowlist": 0}}`, NO_LOCAL],
    ["empty object", `{"browser": {"url_allowlist": {}}}`, NO_LOCAL],
    ["list of hosts", `{"browser": {"url_allowlist": ["intranet.lan"]}}`, ONLY_INTRANET],
    ["list with case and spaces", `{"browser": {"url_allowlist": [" Intranet.LAN "]}}`, ONLY_INTRANET],
    // U+0085 is white space for the project's one definition (Unicode White_Space): the host the administrator wrote is read, not left padded.
    [
      "list entry padded with U+0085",
      `{"browser": {"url_allowlist": ["intranet.lan\\u0085"]}}`,
      ONLY_INTRANET,
    ],
    ["list with a null", `{"browser": {"url_allowlist": ["intranet.lan", null]}}`, ONLY_INTRANET],
    ["list with a blank", `{"browser": {"url_allowlist": ["intranet.lan", " "]}}`, ONLY_INTRANET],
    ["list of a blank only", `{"browser": {"url_allowlist": [" "]}}`, OPEN],
    ["suffix", `{"browser": {"url_allowlist": ["*.lan"]}}`, ONLY_INTRANET],
    ["dot suffix", `{"browser": {"url_allowlist": [".lan"]}}`, ONLY_INTRANET],
    ["network", `{"browser": {"url_allowlist": ["10.0.0.0/24"]}}`, OPEN],
    ["network not covering", `{"browser": {"url_allowlist": ["10.9.0.0/24"]}}`, NO_LOCAL],
    ["text with a comma", `{"browser": {"url_allowlist": "intranet.lan,other.lan"}}`, ONLY_INTRANET],
    ["text with blanks", `{"browser": {"url_allowlist": "intranet.lan other.lan"}}`, ONLY_INTRANET],
    [
      "text with a comma and a blank",
      `{"browser": {"url_allowlist": "other.lan, intranet.lan"}}`,
      ONLY_INTRANET,
    ],
    ["number in the list", `{"browser": {"url_allowlist": ["intranet.lan", 5]}}`, NO_LOCAL],
    ["zero in the list", `{"browser": {"url_allowlist": ["intranet.lan", 0]}}`, NO_LOCAL],
    ["only a number in the list", `{"browser": {"url_allowlist": [5]}}`, NO_LOCAL],
    ["object in the list", `{"browser": {"url_allowlist": [{"a": 1}]}}`, NO_LOCAL],
    ["object with keys", `{"browser": {"url_allowlist": {"intranet.lan": 1}}}`, NO_LOCAL],
    ["section is a text", `{"browser": "x"}`, OPEN],
    ["file is not JSON", `not json`, OPEN],
  ];
  it.each(FORMS)("%s", async (_label, text, expected) => {
    useConfig(text);
    expect(await verdicts()).toEqual(expected);
  });

  it.each(["5", "true"])("%s as the value refuses the local network", async (value) => {
    useConfig(`{"browser": {"url_allowlist": ${value}}}`);
    expect(await verdicts()).toEqual(NO_LOCAL);
  });
});

describe("app.ax_site_aliases and app.ax_dedup_any_ip", () => {
  const SITE = "https://a.lan:8443/x";
  const OTHER = "http://93.184.216.34:9000/";
  const ALIASES: [string, string, string][] = [
    ["absent", `{}`, "a.lan:8443"],
    ["empty object", `{"app": {"ax_site_aliases": {}}}`, "a.lan:8443"],
    ["text alias", `{"app": {"ax_site_aliases": {"8443": "portal"}}}`, "portal"],
    ["number alias", `{"app": {"ax_site_aliases": {"8443": 5}}}`, "5"],
    ["null alias", `{"app": {"ax_site_aliases": {"8443": null}}}`, "a.lan:8443"],
    ["empty alias", `{"app": {"ax_site_aliases": {"8443": ""}}}`, "a.lan:8443"],
    ["true alias", `{"app": {"ax_site_aliases": {"8443": true}}}`, "a.lan:8443"],
    ["list of aliases", `{"app": {"ax_site_aliases": [1]}}`, "a.lan:8443"],
    ["null table", `{"app": {"ax_site_aliases": null}}`, "a.lan:8443"],
    ["app is a text", `{"app": "not an object"}`, "a.lan:8443"],
    ["app is null", `{"app": null}`, "a.lan:8443"],
  ];
  it.each(ALIASES)("aliases: %s", (_label, text, site) => {
    useConfig(text);
    expect(normalizeUrl(SITE)[0]).toBe(site);
  });

  const DEDUP: [string, string, string][] = [
    ["absent", `{}`, "93.184.216.34:9000"],
    ["true", `{"app": {"ax_dedup_any_ip": true}}`, ":9000"],
    ["false", `{"app": {"ax_dedup_any_ip": false}}`, "93.184.216.34:9000"],
    ["null", `{"app": {"ax_dedup_any_ip": null}}`, "93.184.216.34:9000"],
    ["one", `{"app": {"ax_dedup_any_ip": 1}}`, ":9000"],
    ["zero", `{"app": {"ax_dedup_any_ip": 0}}`, "93.184.216.34:9000"],
    ["word yes", `{"app": {"ax_dedup_any_ip": "oui"}}`, ":9000"],
    ["word false", `{"app": {"ax_dedup_any_ip": "false"}}`, "93.184.216.34:9000"],
    ["empty text", `{"app": {"ax_dedup_any_ip": ""}}`, "93.184.216.34:9000"],
    ["list", `{"app": {"ax_dedup_any_ip": [1]}}`, "93.184.216.34:9000"],
    ["empty list", `{"app": {"ax_dedup_any_ip": []}}`, "93.184.216.34:9000"],
    ["object", `{"app": {"ax_dedup_any_ip": {"a": 1}}}`, "93.184.216.34:9000"],
    ["app is a text", `{"app": "not an object"}`, "93.184.216.34:9000"],
  ];
  it.each(DEDUP)("dedup: %s", (_label, text, site) => {
    useConfig(text);
    expect(normalizeUrl(OTHER)[0]).toBe(site);
  });
});

describe("environment variables", () => {
  const BUDGET: [string | undefined, number][] = [
    [undefined, 24000],
    ["", 24000],
    ["30000", 30000],
    [" 30000 ", 30000],
    ["+30000", 30000],
    ["100", 4000],
    ["0", 4000],
    ["-5", 4000],
    ["abc", 24000],
    ["12.5", 24000],
    ["1_000", 24000],
    ["   ", 24000],
  ];
  it.each(BUDGET)("PLAYWRIGHT_RESULT_BUDGET %j", (value, expected) => {
    if (value === undefined) vi.stubEnv("PLAYWRIGHT_RESULT_BUDGET", undefined);
    else vi.stubEnv("PLAYWRIGHT_RESULT_BUDGET", value);
    expect(budgetResultat()).toBe(expected);
  });

  const TIMEOUT: [string | undefined, number][] = [
    [undefined, 10],
    ["", 10],
    ["25", 25],
    [" 25 ", 25],
    ["0", 0],
    ["-3", -3],
    ["2.5", 10],
    ["abc", 10],
  ];
  it.each(TIMEOUT)("PLAYWRIGHT_TIMEOUT %j", (value, expected) => {
    if (value === undefined) vi.stubEnv("PLAYWRIGHT_TIMEOUT", undefined);
    else vi.stubEnv("PLAYWRIGHT_TIMEOUT", value);
    const make = (): number =>
      new ClientNavigateur({ owner: "alice", service: { socket: "/x", jeton: "" } }).delaiS;
    expect(make()).toBe(expected);
  });

  const SIGNAL: [string | undefined, number][] = [
    [undefined, 3],
    ["", 3],
    ["5", 5],
    [" 5 ", 5],
    ["0", 3],
    ["-2", -2],
    ["abc", 3],
    ["2.5", 3],
  ];
  it.each(SIGNAL)("AX_INJECT_MIN_SIGNAL %j", async (value, expected) => {
    vi.resetModules();
    if (value === undefined) vi.stubEnv("AX_INJECT_MIN_SIGNAL", undefined);
    else vi.stubEnv("AX_INJECT_MIN_SIGNAL", value);
    const load = async (): Promise<number> => (await import("../src/ax")).AX_INJECT_MIN_SIGNAL;
    expect(await load()).toBe(expected);
  });
});
