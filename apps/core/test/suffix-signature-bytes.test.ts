// SPDX-License-Identifier: MIT
/** apps/core/test/suffix-signature-bytes.test.ts — pins `userSuffixSig`: the signatures are keys persisted in the chats table. */
import { expect, it } from "vitest";

import { userSuffixSig } from "../src/context/elagage";

const CASES: [string, number, unknown, string][] = [
  ["plain string", 3, "Quelle est la capitale ?", "3:63a5821ad2288b06"],
  [
    "text parts non-ascii",
    0,
    [
      { type: "text", text: "Bonjour é ñ 日本 😀" },
      { text: "suite", type: "text" },
    ],
    "0:e0d5adb2732782b8",
  ],
  [
    "image part",
    2,
    [
      { type: "text", text: "regarde" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA", detail: "low" } },
    ],
    "2:02e3d52554e94100",
  ],
  ["float", 1, { a: 1.5, b: [0.1, 1e-7, 2.0], c: 12345678901234567000 }, "1:6ab58d24ac47063b"],
  ["nan", 1, { a: NaN, b: Infinity }, "1:e89a66ef11165968"],
  ["lone surrogate", 4, "a\ud800b", "4:c644e1a4ff342fc6"],
];

it.each(CASES)("signature of %s", (_name, index, content, expected) => {
  expect(userSuffixSig(index, content)).toBe(expected);
});

it("fails loudly on a cyclic content instead of inventing a signature", () => {
  const cyclic: Record<string, unknown> = {};
  cyclic["self"] = cyclic;
  expect(() => userSuffixSig(1, cyclic)).toThrow(TypeError);
});
