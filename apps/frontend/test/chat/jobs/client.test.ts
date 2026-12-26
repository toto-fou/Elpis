// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/jobs/client.test.ts — background task client: routes, bodies, validation by the contract schemas, errors. */
import { describe, expect, it } from "vitest";

import { stopJobs, loadJobs, setWakeEnabled, reportTyping } from "../../../src/features/chat/jobs/client";
import { clientSurFetch } from "../../aides";
import { job, json, reponse } from "./jobs-tools";

/** Client whose every request gets the same answer; `null` stands for a lost network. */
function withAnswer(answer: Response | null) {
  const calls: { url: string; init?: Record<string, unknown> }[] = [];
  const http = clientSurFetch((url, init) => {
    calls.push({ url, init: init as Record<string, unknown> | undefined });
    return answer;
  });
  return { http, calls };
}

describe("background task client", () => {
  it("list of a chat: chat_id encoded, answer validated", async () => {
    const { http, calls } = withAnswer(json(reponse({ jobs: [job()] })));
    const r = await loadJobs(http, "c 1");
    expect(calls[0]?.url).toBe("/api/jobs?chat_id=c%201");
    expect(r.type === "ok" && r.value.jobs[0]?.id).toBe("j-3f2a1c9e");
  });

  it("list of the account: scope=all", async () => {
    const { http, calls } = withAnswer(json(reponse({ wake_disabled: undefined })));
    await loadJobs(http, null);
    expect(calls[0]?.url).toBe("/api/jobs?scope=all");
  });

  it("never accepts an answer outside the contract, an error status or a lost network", async () => {
    const answers: [Response | null, string][] = [
      [json({ jobs: "no" }), "invalid"],
      [json(reponse({ jobs: [{ ...job(), state: "dormant" } as never] })), "invalid"],
      [json({}, 500), "server"],
      [null, "network"],
      [new Response("not json"), "invalid"],
    ];
    for (const [answer, type] of answers)
      expect((await loadJobs(withAnswer(answer).http, "c1")).type).toBe(type);
  });

  it("JB-12: stops named tasks in POST JSON, answer validated", async () => {
    const { http, calls } = withAnswer(json({ ok: true, stopped: ["j-3f2a1c9e"], not_found: [] }));
    const r = await stopJobs(http, { ids: ["j-3f2a1c9e"] });
    expect(calls[0]?.url).toBe("/api/jobs/stop");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ ids: ["j-3f2a1c9e"] });
    expect(r.type === "ok" && r.value.stopped).toEqual(["j-3f2a1c9e"]);
    expect((await stopJobs(withAnswer(json({ ok: false })).http, { all: true })).type).toBe("invalid");
  });

  it("JB-17: switch in PUT, effective value returned", async () => {
    const { http, calls } = withAnswer(json({ ok: true, wake_disabled: true }));
    expect(await setWakeEnabled(http, "c1", true)).toMatchObject({ type: "ok", value: true });
    expect(calls[0]?.url).toBe("/api/saved/chats/c1/wake");
    expect(calls[0]?.init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ wake_disabled: true });
    expect((await setWakeEnabled(withAnswer(json({}, 403)).http, "c1", true)).type).toBe("forbidden");
  });

  it("JB-08: typing ping in POST, true only when the server accepts it", async () => {
    const { http, calls } = withAnswer(json({ ok: true }));
    expect(await reportTyping(http, "c1")).toBe(true);
    expect(calls[0]?.url).toBe("/api/chat/c1/composing");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(await reportTyping(withAnswer(json({}, 404)).http, "c1")).toBe(false);
    expect(await reportTyping(withAnswer(null).http, "c1")).toBe(false);
  });
});
