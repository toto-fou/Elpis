// SPDX-License-Identifier: MIT
/** packages/common/test/errors.test.ts — isErrno and bestEffort. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { CancelledError } from "../src/annulation";
import {
  bestEffort,
  bestEffortDetached,
  isErrno,
  redactMessage,
  resetWarnThrottle,
  warnThrottled,
} from "../src/errors";
import { brancherJournal } from "../src/journal";

const debug = vi.fn();
const warn = vi.fn();
brancherJournal(() => ({ debug, info: vi.fn(), warn, error: vi.fn() }));

afterEach(() => {
  debug.mockClear();
  warn.mockClear();
});

describe("isErrno", () => {
  it("matches the code only", () => {
    expect(isErrno(Object.assign(new Error("x"), { code: "ENOENT" }), "ENOENT")).toBe(true);
    expect(isErrno(Object.assign(new Error("x"), { code: "EACCES" }), "ENOENT")).toBe(false);
  });
  it("rejects non-objects", () => {
    expect(isErrno(null, "ENOENT")).toBe(false);
    expect(isErrno("ENOENT", "ENOENT")).toBe(false);
    expect(isErrno({}, "ENOENT")).toBe(false);
  });
});

describe("bestEffort", () => {
  it("returns the value of a sync function", () => {
    expect(bestEffort("sync", () => 3)).toBe(3);
    expect(warn).not.toHaveBeenCalled();
  });
  it("returns the value of an async function", async () => {
    await expect(bestEffort("async", async () => "ok")).resolves.toBe("ok");
  });
  it("warns and returns undefined on a sync failure", () => {
    expect(
      bestEffort("sync", () => {
        throw new Error("boom");
      }),
    ).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("sync: Error: boom");
  });
  it("warns and returns undefined on an async failure", async () => {
    await expect(bestEffort("async", () => Promise.reject(new Error("late")))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("async: Error: late");
  });
  it("logs debug when the failure is expected", () => {
    const enoent = Object.assign(new Error("gone"), { code: "ENOENT" });
    bestEffort(
      "rm",
      (): void => {
        throw enoent;
      },
      (e) => isErrno(e, "ENOENT"),
    );
    expect(debug).toHaveBeenCalledWith("rm: Error ENOENT: gone");
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("isErrno narrowing", () => {
  it("narrows to ErrnoException", () => {
    const e: unknown = Object.assign(new Error("x"), { code: "EEXIST" });
    if (isErrno(e, "EEXIST")) expect(e.code).toBe("EEXIST");
    else expect.unreachable();
  });
});

describe("bestEffort robustness", () => {
  it("rethrows a cancellation, sync and async", async () => {
    expect(() =>
      bestEffort("c", (): void => {
        throw new CancelledError("stop");
      }),
    ).toThrow(CancelledError);
    await expect(bestEffort("c", () => Promise.reject(new CancelledError("stop")))).rejects.toBeInstanceOf(
      CancelledError,
    );
    const abort = Object.assign(new Error("a"), { name: "AbortError" });
    await expect(bestEffort("c", () => Promise.reject(abort))).rejects.toBe(abort);
  });
  it("never throws on an unprintable error", () => {
    expect(
      bestEffort("np", (): void => {
        throw Object.create(null);
      }),
    ).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("np: unprintable error");
  });
  it("survives a throwing expected predicate", async () => {
    const boom = (): boolean => {
      throw new Error("predicate");
    };
    expect(
      bestEffort(
        "p",
        (): void => {
          throw new Error("x");
        },
        boom,
      ),
    ).toBeUndefined();
    await expect(bestEffort("p-async", () => Promise.reject(new Error("y")), boom)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });
  it("survives a failing journal", () => {
    warn.mockImplementationOnce(() => {
      throw new Error("journal down");
    });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(
      bestEffort("j", (): void => {
        throw new Error("x");
      }),
    ).toBeUndefined();
  });
  it("handles thenables", async () => {
    const thenable = { then: (ok: (v: number) => void) => ok(7) };
    await expect(bestEffort("t", () => thenable as PromiseLike<number>)).resolves.toBe(7);
    const failing = { then: (_ok: unknown, ko: (e: unknown) => void) => ko(new Error("t")) };
    await expect(bestEffort("t", () => failing as PromiseLike<number>)).resolves.toBeUndefined();
  });
  it("redacts secrets in the logged message", () => {
    bestEffort("r", (): void => {
      throw new Error("GET https://user:pw@host/x failed token=abc123 Authorization: Bearer xyz");
    });
    const line = String(warn.mock.calls[0]?.[0]);
    expect(line).not.toMatch(/pw@|abc123|xyz/u);
    expect(line).toContain("****");
  });
});

describe("redactMessage", () => {
  it.each([
    ["https://u:p@h/", "https://****@h/"],
    ["Bearer abc.def", "Bearer ****"],
    ["password=hunter2&x=1", "password=****&x=1"],
    ["api_key: sk-1", "api_key: ****"],
    ["client_secret=abc", "client_secret=****"],
    ["auth_token=abc", "auth_token=****"],
    ["ELPIS_SERVICE_TOKEN=abcd", "ELPIS_SERVICE_TOKEN=****"],
    ["private_key: xyz", "private_key: ****"],
    ['{"api_key": "sk-1"}', '{"api_key": ****"}'],
    ['{"password":"x"}', '{"password":****"}'],
    ["https://u:pa/ss@h/x", "https://****@h/x"],
    ["https://u:p@ss@h/x", "https://****@h/x"],
    ["Cookie: session=abc; a=b", "Cookie: ****"],
    ["Set-Cookie: sid=1; Path=/", "Set-Cookie: ****"],
    ["plain message", "plain message"],
  ])("%s", (input, out) => {
    expect(redactMessage(input)).toBe(out);
  });

  it("a long message is cut before a partial word, which could hold half a secret", () => {
    const filler = "a ".repeat(990);
    expect(redactMessage(`${filler}https://bob:s3cr3tpass@git.lan/r.git failed`)).toBe(filler);
  });
});

describe("warning throttle", () => {
  afterEach(() => vi.useRealTimers());

  it("warns once per label and error name per minute, then reports the suppressed count", () => {
    vi.useFakeTimers();
    const fail = (): void => {
      throw new TypeError("boom");
    };
    for (let i = 0; i < 4; i++) bestEffort("throttle-a", fail);
    expect(warn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    bestEffort("throttle-a", fail);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[1]?.[0])).toContain("(+3 similar suppressed)");
  });

  it("keys on label and error name", () => {
    vi.useFakeTimers();
    bestEffort("throttle-b", (): void => {
      throw new TypeError("x");
    });
    bestEffort("throttle-b", (): void => {
      throw new RangeError("x");
    });
    bestEffort("throttle-c", (): void => {
      throw new TypeError("x");
    });
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it("warnThrottled uses the given logger", () => {
    const logger = { warn: vi.fn() };
    warnThrottled("throttle-d", new Error("e"), logger);
    warnThrottled("throttle-d", new Error("e"), logger);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("bestEffortDetached", () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown): void => {
    unhandled.push(e);
  };
  afterEach(() => {
    process.off("unhandledRejection", onUnhandled);
    unhandled.length = 0;
  });
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 10));

  it("starts fn synchronously", () => {
    let ran = false;
    bestEffortDetached("detached start", () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });
  it("absorbs an async cancellation at debug, with no unhandled rejection", async () => {
    process.on("unhandledRejection", onUnhandled);
    bestEffortDetached("detached cancel", () => Promise.reject(new CancelledError("stop")));
    await settle();
    expect(unhandled).toEqual([]);
    expect(debug).toHaveBeenCalledWith(expect.stringContaining("detached cancel: cancelled"));
    expect(warn).not.toHaveBeenCalled();
  });
  it("absorbs a sync cancellation", () => {
    expect(() =>
      bestEffortDetached("detached sync cancel", () => {
        throw new CancelledError("stop");
      }),
    ).not.toThrow();
    expect(debug).toHaveBeenCalledWith(expect.stringContaining("detached sync cancel: cancelled"));
  });
  it("warns on any other async failure", async () => {
    process.on("unhandledRejection", onUnhandled);
    bestEffortDetached("detached failure", () => Promise.reject(new TypeError("boom")));
    await settle();
    expect(unhandled).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("detached failure: TypeError: boom"));
  });
});

describe("resetWarnThrottle", () => {
  it("lets the same cause warn again", () => {
    warnThrottled("reset label", new Error("a"));
    warnThrottled("reset label", new Error("a"));
    expect(warn).toHaveBeenCalledTimes(1);
    resetWarnThrottle();
    warnThrottled("reset label", new Error("a"));
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
