// SPDX-License-Identifier: MIT
/** packages/http/test/stat-headers.test.ts — size, Last-Modified and ETag of a sent file from its stat: the ETag hashes `<mtime seconds>-<size>`, the seconds written as `sec + nsec * 1e-9` (clients keep the ETags they were sent). */
import { describe, expect, it } from "vitest";

import { entetesStat } from "../src";

describe("entetesStat", () => {
  const rows: [bigint, number, Record<string, string>][] = [
    [
      1700000000250000000n,
      10,
      {
        "content-length": "10",
        "last-modified": "Tue, 14 Nov 2023 22:13:20 GMT",
        etag: '"e085d01dfba3f06a6b35d328b7347a75"',
      },
    ],
    [
      1733390000123456789n,
      0,
      {
        "content-length": "0",
        "last-modified": "Thu, 05 Dec 2024 09:13:20 GMT",
        etag: '"253613418740e4b17f3b1307ee07bf69"',
      },
    ],
    // A whole-second mtime keeps its `.0` in the hashed text, so an ETag a client holds stays valid.
    [
      1700000000000000000n,
      5,
      {
        "content-length": "5",
        "last-modified": "Tue, 14 Nov 2023 22:13:20 GMT",
        etag: '"566ac90eb3f60063615e7901edfbe068"',
      },
    ],
    [
      -1500000000250000000n,
      7,
      {
        "content-length": "7",
        "last-modified": "Tue, 20 Jun 1922 21:19:59 GMT",
        etag: '"7e7286e49763251ef6e4eee5c83c122c"',
      },
    ],
  ];
  it.each(rows)("%s ns, %s bytes", (ns, size, expected) => {
    expect(entetesStat(ns, size)).toEqual(expected);
  });
});
