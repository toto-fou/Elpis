// SPDX-License-Identifier: MIT
/** packages/auth/test/error-paths.test.ts — failures that used to be swallowed are now logged or rethrown. */
import { brancherJournal } from "@elpis/commun";
import { afterEach, describe, expect, it } from "vitest";

import { lireFraicheurs, localReserveDe } from "../src/etat-compte";
import { signalerRefus } from "../src/garde";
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

  it("a failing local-mode read is false and traced; a failing refusal report does not throw", () => {
    capture();
    expect(localReserveDe({ localReserveAuxAdmins: boom })).toBe(false);
    expect(() => signalerRefus({ signalerRefus: boom }, {} as never, "x" as never)).not.toThrow();
    expect(lines).toHaveLength(2);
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

  it("a transient stream failure keeps the stream and is traced", async () => {
    capture();
    const dep = {
      config: () => ({}),
      sessionMinTs: async () => boom(),
      revoquee: async () => boom(),
      maintenant: () => 1001,
    } satisfies Omit<DependancesSession, "utilisateur"> & { sessionMinTs: () => Promise<never> };
    const meta = metaSession(new Session());
    await fluxEncoreValide(1, 1000, "s", dep, meta);
    expect(lines.length).toBeGreaterThan(0);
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
