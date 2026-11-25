// SPDX-License-Identifier: MIT
/** packages/securite/test/failure-paths.test.ts — handled failures stay refusals or fallbacks and are traced without any message. */
import { createHmac } from "node:crypto";
import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  arreterAudit,
  avantArretAudit,
  configureAudit,
  jsonDetailsRapide,
  oublierConfigurationAudit,
} from "../src/audit";
import { modeEntree } from "../src/confinement";
import { fsyncDirectory } from "../src/fsync-directory";
import { userIdFor, usernameFor, userNetworkProfileId, verify } from "../src/identite";
import { brancherComptes, brancherJournal } from "../src/ports";
import { blockRemoteUrlReason } from "../src/ssrf";
import { traceFailure } from "../src/trace";
import { urlNonAmbigue } from "../src/url-whatwg";
import { capturerJournal } from "./aides";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-failure-paths-"));
});

afterEach(() => {
  brancherJournal(null);
  brancherComptes(null);
  rmSync(dir, { recursive: true, force: true });
});

const text = (lines: string[][]): string => lines.map((l) => l.join(" ")).join("\n");

describe("traceFailure", () => {
  it("expected failure: debug with the error name only", () => {
    const lines = capturerJournal();
    traceFailure("test: expected", new RangeError("secret-detail"), true);
    expect(lines).toEqual([["DEBUG", "[securite] test: expected: RangeError"]]);
  });

  it("unexpected failure: one throttled warning per minute, name only, never the message", () => {
    const lines = capturerJournal();
    for (let i = 0; i < 3; i++) traceFailure("test: unexpected", new TypeError("secret-detail"), false);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.[0]).toBe("WARNING");
    expect(text(lines)).toContain("TypeError");
    expect(text(lines)).not.toContain("secret-detail");
  });

  it("keeps an errno code, drops anything else, and never throws on a hostile error or predicate", () => {
    const lines = capturerJournal();
    traceFailure("test: errno", Object.assign(new Error("m"), { code: "EACCES" }), true);
    traceFailure("test: free code", Object.assign(new Error("m"), { code: "secret value" }), true);
    expect(lines.map((l) => l[1])).toEqual([
      "[securite] test: errno: Error EACCES",
      "[securite] test: free code: Error",
    ]);
    const hostile = Object.defineProperty(new Error("m"), "name", {
      get() {
        throw new Error("getter");
      },
    });
    expect(() => traceFailure("test: hostile", hostile, true)).not.toThrow();
    expect(() =>
      traceFailure("test: predicate", new Error("m"), () => {
        throw new Error("predicate");
      }),
    ).not.toThrow();
  });

  it("never throws when the journal does", () => {
    brancherJournal(() => {
      throw new Error("journal down");
    });
    expect(() => traceFailure("test: journal down", new Error("x"), true)).not.toThrow();
  });
});

describe("identity envelope: refusals stay refusals", () => {
  const key = "unit-test-key";
  const header = (payload: string): string => {
    const raw = Buffer.from(payload, "utf8");
    const mac = createHmac("sha256", key).update(raw).digest();
    return `${raw.toString("base64url")}.${mac.toString("base64url")}`;
  };

  it("undecodable envelope: null and a debug trace without the input", () => {
    const lines = capturerJournal();
    expect(verify("a.a", key)).toBeNull();
    expect(lines.some(([level, m]) => level === "DEBUG" && m?.includes("undecodable envelope"))).toBe(true);
  });

  it("valid MAC over a payload that is not JSON: null, payload never logged", () => {
    const lines = capturerJournal();
    expect(verify(header("not-json-payload"), key)).toBeNull();
    expect(text(lines)).toContain("signed payload is not JSON");
    expect(text(lines)).not.toContain("not-json-payload");
  });
});

describe("account lookups fall back and warn", () => {
  const failing = {
    getUsernameById: () => Promise.reject(new Error("db down")),
    getUserIdByUsername: () => Promise.reject(new Error("db down")),
    getNetworkProfileId: () => Promise.reject(new Error("db down")),
  };

  it("username: placeholder name", async () => {
    const lines = capturerJournal();
    brancherComptes(failing);
    expect(await usernameFor(7)).toBe("user_7");
    expect(text(lines)).toContain("identity: username lookup");
    expect(text(lines)).not.toContain("db down");
  });

  it("user id: 0", async () => {
    const lines = capturerJournal();
    brancherComptes(failing);
    expect(await userIdFor("nobody")).toBe(0);
    expect(text(lines)).toContain("identity: user id lookup");
  });

  it("network profile: the most restrictive one", async () => {
    const lines = capturerJournal();
    brancherComptes(failing);
    expect(await userNetworkProfileId(7)).toBe("isolated");
    expect(text(lines)).toContain("identity: network profile lookup");
  });
});

describe("ssrf guard stays closed", () => {
  it("unexpected resolver failure: refused, warning without the message", async () => {
    const lines = capturerJournal();
    const reason = await blockRemoteUrlReason("https://example.com/", {
      resoudre: () => Promise.reject(new TypeError("secret-detail")),
    });
    expect(reason).toBe("unresolvable_host");
    expect(lines[0]?.[0]).toBe("WARNING");
    expect(text(lines)).not.toContain("secret-detail");
  });

  it("an error whose name getter throws still yields a refusal", async () => {
    capturerJournal();
    const hostile = Object.defineProperty(new Error("m"), "name", {
      get() {
        throw new Error("getter");
      },
    });
    const reason = await blockRemoteUrlReason("https://example.com/", {
      resoudre: () => Promise.reject(hostile),
    });
    expect(reason).toBe("unresolvable_host");
  });

  it("DNS failure: refused, debug trace only", async () => {
    const lines = capturerJournal();
    const reason = await blockRemoteUrlReason("https://example.com/", {
      resoudre: () =>
        Promise.reject(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })),
    });
    expect(reason).toBe("unresolvable_host");
    expect(lines.map((l) => l[0])).toEqual(["DEBUG"]);
  });

  it("unparsable URL: refused as ambiguous with a debug trace", () => {
    const lines = capturerJournal();
    expect(urlNonAmbigue("http://[bad")).toBe(false);
    expect(lines.map((l) => l[0])).toEqual(["DEBUG"]);
  });
});

describe("filesystem fallbacks are traced", () => {
  it("fsync of a missing directory: no throw, one warning; of a real one: silent", () => {
    const lines = capturerJournal();
    fsyncDirectory(dir);
    expect(lines).toEqual([]);
    expect(() => fsyncDirectory(join(dir, "missing"))).not.toThrow();
    expect(text(lines)).toContain("open of a directory for fsync");
  });

  it("modeEntree: 0 for a vanished entry, with a debug trace", () => {
    const lines = capturerJournal();
    const fd = openSync(dir, "r");
    try {
      expect(modeEntree(fd, "vanished")).toBe(0);
    } finally {
      closeSync(fd);
    }
    expect(lines.map((l) => l[0])).toEqual(["DEBUG"]);
  });
});

describe("audit writer stop", () => {
  it("a failing before-stop callback is warned about and the end line is still written", () => {
    const lines = capturerJournal();
    oublierConfigurationAudit();
    const audit = join(dir, "audit");
    configureAudit({ auditDir: audit, hmacKeyPath: join(dir, "absent"), maintenant: () => 1 });
    const off = avantArretAudit(() => {
      throw new Error("callback failed");
    });
    arreterAudit();
    off();
    const file = readdirSync(audit)[0] ?? "";
    expect(readFileSync(join(audit, file), "utf-8")).toContain('"audit.writer.stop"');
    expect(text(lines)).toContain("audit: before-stop callback");
  });

  it("a cancelled before-stop callback still lets the end line be written and the file closed", () => {
    capturerJournal();
    oublierConfigurationAudit();
    const audit = join(dir, "audit");
    configureAudit({ auditDir: audit, hmacKeyPath: join(dir, "absent"), maintenant: () => 1 });
    const off = avantArretAudit(() => {
      throw new DOMException("cancelled", "AbortError");
    });
    expect(() => arreterAudit()).toThrow();
    off();
    const file = readdirSync(audit)[0] ?? "";
    expect(readFileSync(join(audit, file), "utf-8")).toContain('"audit.writer.stop"');
  });

  it("details outside the simple domain take the slow path with no failure log", () => {
    const lines = capturerJournal();
    expect(jsonDetailsRapide({ when: new Date(0) })).toBeNull();
    expect(lines).toEqual([]);
  });
});
