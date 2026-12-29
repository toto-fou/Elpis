// SPDX-License-Identifier: MIT
/** apps/core/test/jobs/host-calls.test.ts — files attached to deleted chats: what the core asks the tool host of the account. */
import type { Base } from "@elpis/db";
import { expect, it, vi } from "vitest";

const { ask, hostOf } = vi.hoisted(() => ({ ask: vi.fn(), hostOf: vi.fn() }));
vi.mock("../../src/sandbox/driver", () => ({ callHost: ask }));
vi.mock("../../src/relay/hotes", () => ({ sandboxHostFor: hostOf }));
vi.mock("@elpis/auth", async (original) => ({
  ...(await original<object>()),
  getUsernameById: async () => "alice",
}));

import { hoteJobsParDefaut } from "../../src/jobs/hote";

it("asked in the name of the account, a suspended one included; nothing without a host", async () => {
  const port = hoteJobsParDefaut({} as Base);
  hostOf.mockResolvedValue(null);
  await port.eraseAttachments(3, ["c1"]);
  expect(ask).not.toHaveBeenCalled();
  hostOf.mockResolvedValue({ id: "local" });
  await port.eraseAttachments(3, ["c1", "c2"]);
  expect(ask.mock.calls).toEqual([
    [
      { id: "local" },
      3,
      "alice",
      "POST",
      "/api/internal/sandbox/erase-attachments",
      expect.objectContaining({ json: { chat_ids: ["c1", "c2"] }, allowSuspended: true }),
    ],
  ]);
});
