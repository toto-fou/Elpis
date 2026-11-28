// SPDX-License-Identifier: MIT
/** apps/core/test/git/provider-reply-schema.test.ts — the readers of forge replies: arbitrary input never throws and never changes, results have the declared types, traces name paths and never values, the keys the consumers read are in the results. */
import { brancherJournal, resetWarnThrottle } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bodyText,
  readApiReply,
  readBitbucketCloudRepos,
  readBitbucketServerRepos,
  readCreatedPr,
  readGithubRepos,
  readGitlabRepos,
  readOpenPrs,
  readUser,
} from "../../src/git/provider-reply-schema";
import type { PrKind } from "../../src/git/provider-reply-schema";

const warn = vi.fn();
beforeEach(() => {
  resetWarnThrottle();
  brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
});
afterEach(() => warn.mockClear());

/** Deterministic generator (mulberry32). */
function generator(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = [
  "ok",
  "status",
  "error",
  "body",
  "login",
  "username",
  "nickname",
  "full_name",
  "clone_url",
  "private",
  "description",
  "updated_at",
  "html_url",
  "path_with_namespace",
  "http_url_to_repo",
  "visibility",
  "last_activity_at",
  "web_url",
  "is_private",
  "updated_on",
  "links",
  "clone",
  "html",
  "self",
  "href",
  "name",
  "slug",
  "project",
  "key",
  "public",
  "values",
  "number",
  "iid",
  "id",
  "head",
  "base",
  "ref",
  "source",
  "destination",
  "branch",
  "fromRef",
  "toRef",
  "displayId",
  "__proto__",
  "constructor",
  "toString",
];
const SECRET = "SECRET-VALUE-9f3a";

/** An arbitrary JSON-like value; `depth` bounds the nesting. */
function arbitrary(rand: () => number, depth = 0): unknown {
  const pick = Math.floor(rand() * (depth > 3 ? 9 : 12));
  switch (pick) {
    case 0:
      return null;
    case 1:
      return rand() < 0.5;
    case 2:
      return Math.floor(rand() * 2000) - 1000;
    case 3:
      return rand() * 1e6;
    case 4:
      return SECRET;
    case 5:
      return ["", "https://h/o/a.git", "main", "HTTPS", "http", "https"][Math.floor(rand() * 6)];
    case 6:
      return [Number.NaN, Infinity, -0, 2 ** 53, 10n ** 20n][Math.floor(rand() * 5)];
    case 7:
      return new Date(0);
    case 8:
      return undefined;
    case 9:
      return Array.from({ length: Math.floor(rand() * 4) }, () => arbitrary(rand, depth + 1));
    default: {
      const o: Record<string, unknown> = {};
      for (let i = 0, n = Math.floor(rand() * 6); i < n; i++) {
        const k = KEYS[Math.floor(rand() * KEYS.length)] as string;
        Object.defineProperty(o, k, {
          value: arbitrary(rand, depth + 1),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      return o;
    }
  }
}

const snapshot = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "bigint"
      ? `${x}n`
      : x === undefined
        ? "<undefined>"
        : typeof x === "number" && !Number.isFinite(x)
          ? String(x)
          : x,
  );

const isText = (v: unknown): boolean => v === null || typeof v === "string";
const isInteger = (v: unknown): boolean => v === null || Number.isSafeInteger(v);

const KINDS: readonly PrKind[] = ["github", "gitlab", "gitea", "bitbucket-cloud", "bitbucket-server"];

describe("arbitrary replies: a typed result or the declared absence, never a throw, never a mutation", () => {
  it("the envelope reads as a boolean ok, an integer or null status, a text or null error", () => {
    const rand = generator(1);
    for (let i = 0; i < 10_000; i++) {
      const raw = arbitrary(rand);
      const reply =
        typeof raw === "object" && raw !== null && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : {};
      const before = snapshot(reply);
      const r = readApiReply(reply);
      expect(snapshot(reply)).toBe(before);
      expect(typeof r.ok).toBe("boolean");
      expect(isInteger(r.status)).toBe(true);
      expect(isText(r.error)).toBe(true);
      expect(typeof bodyText(r)).toBe("string");
    }
  });

  it("the account reader gives texts or null, and null for a body that is not an object", () => {
    const rand = generator(2);
    for (let i = 0; i < 10_000; i++) {
      const body = arbitrary(rand);
      const before = snapshot(body);
      const u = readUser(body);
      expect(snapshot(body)).toBe(before);
      if (u === null) continue;
      for (const v of [u.login, u.username, u.nickname]) expect(isText(v)).toBe(true);
    }
  });

  it("repository readers list only repositories with a clone address, every field typed", () => {
    const rand = generator(3);
    const readers = [readGithubRepos, readGitlabRepos, readBitbucketCloudRepos, readBitbucketServerRepos];
    for (let i = 0; i < 10_000; i++) {
      const body = arbitrary(rand);
      for (const read of readers) {
        const before = snapshot(body);
        const repos = read(body);
        expect(snapshot(body)).toBe(before);
        if (repos === null) continue;
        for (const r of repos) {
          expect(Object.keys(r)).toEqual([
            "full_name",
            "clone_url",
            "private",
            "description",
            "updated_at",
            "web_url",
          ]);
          expect(typeof r.clone_url === "string" && r.clone_url !== "").toBe(true);
          expect(typeof r.private).toBe("boolean");
          expect(typeof r.description).toBe("string");
          for (const v of [r.full_name, r.updated_at, r.web_url]) expect(isText(v)).toBe(true);
        }
      }
    }
  });

  it("pull request readers give typed values for any list or created body", () => {
    const rand = generator(4);
    for (let i = 0; i < 10_000; i++) {
      const body = arbitrary(rand);
      for (const kind of KINDS) {
        const before = snapshot(body);
        const created = readCreatedPr(kind, body);
        const open = readOpenPrs(kind, body);
        expect(snapshot(body)).toBe(before);
        for (const pr of created === null ? open : [created, ...open]) {
          expect(isText(pr.url) && isText(pr.from) && isText(pr.to)).toBe(true);
          expect(isInteger(pr.number)).toBe(true);
        }
      }
    }
  });

  it("a trace names a path and never a value", () => {
    const rand = generator(5);
    for (let i = 0; i < 2_000; i++) {
      resetWarnThrottle();
      const body = arbitrary(rand);
      readGithubRepos([
        { clone_url: "https://h/a.git", full_name: SECRET, private: SECRET, description: [SECRET] },
        body,
      ]);
      readBitbucketServerRepos({ values: [body, { slug: SECRET, links: SECRET }] });
      readOpenPrs("gitea", [{ head: SECRET, html_url: { SECRET } }, body]);
    }
    expect(warn).toHaveBeenCalled();
    for (const [message] of warn.mock.calls) expect(String(message)).not.toContain(SECRET);
  });
});

describe("what the consumers read is in the results", () => {
  it("a repository carries the six keys the page and the route filters read", () => {
    const [repo] =
      readGithubRepos([
        {
          full_name: "o/a",
          clone_url: "https://h/o/a.git",
          private: true,
          description: "d",
          updated_at: "t",
          html_url: "u",
        },
      ]) ?? [];
    expect(repo).toEqual({
      full_name: "o/a",
      clone_url: "https://h/o/a.git",
      private: true,
      description: "d",
      updated_at: "t",
      web_url: "u",
    });
  });

  it("a pull request carries the address and the number the tool host returns", () => {
    expect(readCreatedPr("github", { html_url: "https://h/o/r/pull/1", number: 1 })).toEqual({
      url: "https://h/o/r/pull/1",
      number: 1,
      from: null,
      to: null,
    });
  });
});

describe("one unreadable item never fails the others", () => {
  it("an item that is not an object is skipped and traced once, the rest is listed", () => {
    const good = { clone_url: "https://h/o/a.git", full_name: "o/a" };
    const repos = readGithubRepos([5, good, null, "text", good]);
    expect(repos?.map((r) => r.full_name)).toEqual(["o/a", "o/a"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("repository skipped");
  });

  it("a field of the wrong type reads as absent and the repository stays listed", () => {
    const repos = readGitlabRepos([
      {
        http_url_to_repo: "https://h/g/a.git",
        path_with_namespace: 5,
        visibility: ["public"],
        description: {},
      },
    ]);
    expect(repos).toEqual([
      {
        full_name: null,
        clone_url: "https://h/g/a.git",
        private: true,
        description: "",
        updated_at: null,
        web_url: null,
      },
    ]);
  });

  it("a visibility flag that cannot be read takes the restrictive value", () => {
    const item = { clone_url: "https://h/o/a.git" };
    expect(readGithubRepos([{ ...item, private: "false" }])?.[0]?.private).toBe(true);
    expect(readGithubRepos([{ ...item, private: false }])?.[0]?.private).toBe(false);
    expect(
      readBitbucketServerRepos({
        values: [{ slug: "a", links: { clone: [{ name: "http", href: "http://b/a.git" }] }, public: "yes" }],
      })?.[0]?.private,
    ).toBe(true);
  });
});
