// SPDX-License-Identifier: MIT
/** apps/toolhost/test/etag-agent-bytes.test.ts — pins the ETag of a sandbox file for a fixed size, mtime_ns and inode. */
import { expect, it } from "vitest";

import { etagAgent } from "../src/reponse-agent";

it("pins the ETag of exact big integers and small ones", () => {
  expect(etagAgent(12, "1764000000123456789", "9007199254740993")).toBe('"b0f1795e9ab341e4498a1d1ddc4c8b92"');
  expect(etagAgent(7, "1700000000123456789", "42")).toBe('"df05b61c2fc28c3ff22de8f74c633b16"');
});

it("hashes a whole-second mtime with its `.0`, so an ETag a client holds stays valid", () => {
  expect(etagAgent(5, "1700000000000000000", "3")).toBe('"1d146ab8378eb470f7d6bbd4fd340797"');
});
