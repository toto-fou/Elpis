// SPDX-License-Identifier: MIT
/** apps/core/test/llm/silent-failures.test.ts — failures that used to vanish are now traced, and unexpected ones are no longer swallowed. */
import { brancherJournal } from "@elpis/common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { errorBodyText } from "../../src/llm/reprises";
import { ResponseNotRead } from "../../src/llm/client-http";
import {
  surChangementDeModele,
  surInvalidationGlobale,
  viderAuChangement,
  viderInscrit,
} from "../../src/llm/registre-caches";
import { Disjoncteur } from "../../src/llm/scheduler/disjoncteur";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));

afterEach(() => warn.mockClear());

const messages = (): string[] => warn.mock.calls.map((c) => String(c[0]));

describe("cache registries", () => {
  it("traces a failing reset callback and still runs the others", () => {
    const suite = vi.fn();
    surChangementDeModele("silent-a", () => {
      throw new Error("boom");
    });
    surChangementDeModele("silent-b", suite);
    viderAuChangement();
    expect(suite).toHaveBeenCalledOnce();
    expect(messages().some((m) => m.includes("[llm] cache reset callback failed: Error: boom"))).toBe(true);
  });

  it("traces a failing size callback and reports 0", () => {
    surInvalidationGlobale("silent-size", () => {
      throw new Error("size boom");
    });
    expect(viderInscrit("silent-size")).toBe(0);
    expect(messages().some((m) => m.includes("[llm] cache size callback silent-size failed"))).toBe(true);
  });
});

describe("errorBodyText", () => {
  it("returns an empty text for a body that was never read", () => {
    const e = {
      response: {
        get text(): string {
          throw new ResponseNotRead();
        },
      },
    };
    expect(errorBodyText(e)).toBe("");
  });

  it("no longer swallows an unexpected failure", () => {
    const e = {
      response: {
        get text(): string {
          throw new TypeError("unexpected");
        },
      },
    };
    expect(() => errorBodyText(e)).toThrow("unexpected");
  });
});

describe("circuit breaker", () => {
  it("traces an error it could not classify instead of dropping it", () => {
    const d = new Disjoncteur(
      { enabled: true, failsToOpen: 1, cooldownS: 5 },
      () => 0,
      () => {
        throw new Error("classifier broke");
      },
    );
    expect(() => d.noteTransportFailure("m", new Error("x"))).not.toThrow();
    expect(messages().some((m) => m.includes("[llm] circuit breaker could not classify an error"))).toBe(
      true,
    );
  });
});
