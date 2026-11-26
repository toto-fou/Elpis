// SPDX-License-Identifier: MIT
/** apps/toolhost/test/etag-agent-bytes.test.ts — pins the ETag of a sandbox file for a fixed size, mtime_ns and inode. */
import { expect, it } from "vitest";

import { etagAgent } from "../src/reponse-agent";

it("pins the ETag of exact big integers, small ones and a missing inode", () => {
  expect(etagAgent(12, 1764000000123456789n, 9007199254740993n)).toBe('"b0f1795e9ab341e4498a1d1ddc4c8b92"');
  expect(etagAgent(7, 1_700_000_000_123_456_789n, 42)).toBe('"df05b61c2fc28c3ff22de8f74c633b16"');
  expect(etagAgent(0, 0, null)).toBe('"a8a95aba13cec69a86a0a14ddd966cea"');
});
