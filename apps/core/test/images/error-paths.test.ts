// SPDX-License-Identifier: MIT
/** apps/core/test/images/error-paths.test.ts — images: failures that used to vanish are logged, expected ones stay quiet. */
import type * as Fs from "node:fs";
import type * as Tls from "node:tls";
import { afterEach, describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";

const warn = vi.fn();
const error = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error }));

const sysFail = vi.hoisted(() => ({ ca: true, fragment: true }));

vi.mock("node:tls", async (importOriginal) => {
  const real = await importOriginal<typeof Tls>();
  return {
    ...real,
    default: real,
    getCACertificates: (type?: string) => {
      if (sysFail.ca && type === "system") throw new Error("no system store");
      return real.getCACertificates(type as "default");
    },
  };
});

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof Fs>();
  const eacces = (): never => {
    throw Object.assign(new Error("denied"), { code: "EACCES" });
  };
  return {
    ...real,
    default: real,
    statSync: ((p: string, ...rest: unknown[]) =>
      sysFail.fragment && String(p).includes("IMAGE_PROMPT_ENHANCE")
        ? eacces()
        : (real.statSync as (...a: unknown[]) => unknown)(p, ...rest)) as typeof real.statSync,
  };
});

import { FALLBACK, systemPrompt } from "../../src/images/enrichissement";
import { sizeForRatio } from "../../src/images/config";
import { tls } from "../../src/images/http";

afterEach(() => {
  warn.mockClear();
  error.mockClear();
});

describe("images error paths", () => {
  it("warns and keeps the bundled roots when the system CA store is unavailable", () => {
    const ctx = tls(true);
    expect(ctx).not.toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("[images] system CA store unavailable"));
  });
  it("warns when the prompt fragment cannot be inspected and falls back to the bundled text", () => {
    expect(systemPrompt()).toBe(FALLBACK);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[images] prompt fragment stat: Error EACCES"));
  });
  it("a malformed ratio still yields a square", () => {
    expect(sizeForRatio("a:b", 1024)).toEqual([1024, 1024]);
    expect(warn).not.toHaveBeenCalled();
  });
});
