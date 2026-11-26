// SPDX-License-Identifier: MIT
/** packages/auth/test/error-paths.test.ts — failures that used to be swallowed are now logged or rethrown. */
import { createHmac } from "node:crypto";

import { brancherJournal, CancelledError } from "@elpis/common";
import { ErreurOperation } from "@elpis/db";
import { afterEach, describe, expect, it, vi } from "vitest";

import { lireSession } from "../src/cookie";
import { toucherJeton } from "../src/jetons";
import { lireFraicheurs, localReserveDe } from "../src/etat-compte";
import { signalerRefus } from "../src/garde";
import { poserIdentite } from "./aides-session";
import { ouvrirSession } from "../src/ouverture";
import { dureeMaxSession } from "../src/revocations";
import { fluxEncoreValide, metaSession, Session, validerSession } from "../src/session";
import type { DependancesSession } from "../src/session";

const lines: string[] = [];
const capture = (): void => {
  lines.length = 0;
  const w = (...a: unknown[]): void => void lines.push(a.map(String).join(" "));
  brancherJournal(() => ({ debug: w, info: w, warn: w, error: w }));
};
afterEach(() => brancherJournal(null));

const boom = (): never => {
  throw new Error("backend down");
};

describe("auth error paths", () => {
  it("a failing freshness read yields an empty table and a warning", async () => {
    capture();
    const out = await lireFraicheurs({ fraicheursFournisseurs: async () => boom() });
    expect(out.size).toBe(0);
    expect(lines.join("\n")).toMatch(/provider freshness read.*backend down/u);
  });

  it("a failing local-mode read fails closed and is logged at error", () => {
    const errors: string[] = [];
    brancherJournal(() => ({
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: (...a) => void errors.push(a.join(" ")),
    }));
    expect(localReserveDe({ localReserveAuxAdmins: boom })).toBe(true);
    expect(localReserveDe({})).toBe(false);
    expect(errors.join("\n")).toMatch(/restricting local accounts/u);
  });

  it("a failing refusal report does not throw and is traced", () => {
    capture();
    expect(() => signalerRefus({ signalerRefus: boom }, {} as never, "x" as never)).not.toThrow();
    expect(lines.join("\n")).toMatch(/refusal report/u);
  });

  it("a failing revocation lookup refuses the session and warns", async () => {
    capture();
    const s = new Session();
    ouvrirSession(s, { uid: 1, methode: "password", maintenant: 1000, dureeMax: 500 });
    poserIdentite(s, { _sid: "sid-1" });
    const dep: DependancesSession = {
      config: () => ({}),
      utilisateur: async () => ({ id: 1, is_admin: 0 }),
      revoquee: async () => boom(),
      maintenant: () => 1001,
    };
    expect((await validerSession(s, 1, dep)).valide).toBe(false);
    expect(lines.join("\n")).toMatch(/revocation lookup failed/u);
  });

  it("a signed cookie whose payload is not an object reads as no session", () => {
    const charge = Buffer.from("null").toString("base64url");
    const sig = createHmac("sha256", "k").update(`elpis.session.v1.${charge}`).digest("base64url");
    expect(lireSession(`${charge}.${sig}`, "k", 3600, 1000)).toBeNull();
    const nombre = Buffer.from("42").toString("base64url");
    const sig2 = createHmac("sha256", "k").update(`elpis.session.v1.${nombre}`).digest("base64url");
    expect(lireSession(`${nombre}.${sig2}`, "k", 3600, 1000)).toBeNull();
  });

  it("a failing token touch never fails the request and is traced", async () => {
    capture();
    const base = { run: async () => boom() };
    await toucherJeton({ base, maintenant: () => 1e9 } as never, 7, null);
    expect(lines.join("\n")).toMatch(/tool token last_used_at touch/u);
  });

  it("a failing account lookup refuses the session and says why", async () => {
    capture();
    const s = new Session();
    ouvrirSession(s, { uid: 1, methode: "password", maintenant: 1000, dureeMax: 500 });
    const dep: DependancesSession = {
      config: () => ({}),
      utilisateur: async () => boom(),
      revoquee: async () => false,
      maintenant: () => 1001,
    };
    expect((await validerSession(s, 1, dep)).valide).toBe(false);
    expect(lines.join("\n")).toMatch(/account lookup failed/u);
  });

  it("a stream lookup failure rejects and is traced by name and code only", async () => {
    capture();
    const meta = metaSession(new Session());
    const base = { config: () => ({}), maintenant: () => 1001 };
    const failing = async (): Promise<never> => boom();
    await expect(
      fluxEncoreValide(1, 1000, "s", { ...base, sessionMinTs: failing, revoquee: async () => false }, meta),
    ).rejects.toThrow("backend down");
    await expect(
      fluxEncoreValide(1, 1000, "s", { ...base, sessionMinTs: async () => 0, revoquee: failing }, meta),
    ).rejects.toThrow("backend down");
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).toMatch(/stream revalidation: lookup failed/u);
    expect(lines.join("\n")).not.toContain("backend down");
  });

  it("a missing revoked_sessions table is not a stream failure and is not traced", async () => {
    capture();
    const meta = metaSession(new Session());
    const dep = {
      config: () => ({}),
      maintenant: () => 1001,
      sessionMinTs: async () => 0,
      revoquee: async () => {
        throw new ErreurOperation("no such table: revoked_sessions");
      },
    };
    expect(await fluxEncoreValide(1, 1000, "s", dep, meta)).toBe(true);
    expect(lines).toEqual([]);
  });

  it("a cancellation during a lookup is rethrown without being traced as a lookup failure", async () => {
    capture();
    const cancelled = new CancelledError("stop");
    const dep = {
      config: () => ({}),
      maintenant: () => 1001,
      sessionMinTs: async () => 0,
      revoquee: async () => {
        throw cancelled;
      },
    };
    await expect(fluxEncoreValide(1, 1000, "s", dep, metaSession(new Session()))).rejects.toBe(cancelled);
    expect(lines).toEqual([]);
  });

  it("only expected Python-style errors fall back; anything else propagates", () => {
    expect(dureeMaxSession({ security: { session: { max_age_sec: "abc" } } })).toBe(86400);
    const config = {
      security: {
        session: {
          get max_age_sec(): number {
            throw new Error("getter failed");
          },
        },
      },
    };
    expect(() => dureeMaxSession(config)).toThrow(/getter failed/u);
  });
});
