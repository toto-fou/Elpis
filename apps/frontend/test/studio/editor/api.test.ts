// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/editor/api.test.ts — the AI edit stream: progress events, variants, errors, an unreadable or off-contract line shown as an error, a stop; saved versions and discarded variants. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { discardVariants, saveVersion, streamImageEdit } from "../../../src/features/studio/editor/api";
import type { EditProgress } from "../../../src/features/studio/editor/api";
import { clientSurFetch, faireClient, json } from "../../aides";
import { ndjson, storedImage } from "./fixtures";

const BODY = { prompt: "add lanterns", n: 2 };
const DONE = JSON.stringify({ event: "done", variants: [storedImage("v1"), storedImage("v2")] });

async function run(lines: readonly string[], signal = new AbortController().signal) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const http = clientSurFetch((url, init) => {
    calls.push({ url, init });
    return ndjson(lines);
  });
  const progress: EditProgress[] = [];
  const outcome = await streamImageEdit(http, "img 1", BODY, signal, (e) => progress.push(e));
  return { outcome, progress, calls };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AI edit stream", () => {
  it("posts the instruction and passes queue and progress on, then gives the variants", async () => {
    const { outcome, progress, calls } = await run([
      JSON.stringify({ event: "queued", position: 2 }),
      JSON.stringify({ event: "progress", status: "started", pct: 40 }),
      DONE,
    ]);
    expect(calls[0]?.url).toBe("/api/images/img%201/edit");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(BODY);
    expect(progress).toEqual([
      { event: "queued", position: 2 },
      { event: "progress", status: "started", pct: 40 },
    ]);
    expect(outcome.type).toBe("done");
    expect(outcome.type === "done" && outcome.variants.map((v) => v.id)).toEqual(["v1", "v2"]);
  });

  it("an error event ends the run with the server's message", async () => {
    const { outcome } = await run([JSON.stringify({ event: "error", message: "Moteur occupé" }), DONE]);
    expect(outcome).toEqual({ type: "failed", message: "Moteur occupé" });
  });

  it("an unreadable line is an error, not skipped, and the lines after it are not read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { outcome, progress } = await run([
      "{not json",
      JSON.stringify({ event: "queued", position: 1 }),
      DONE,
    ]);
    expect(outcome).toEqual({ type: "failed", message: "Réponse illisible du serveur" });
    expect(progress).toEqual([]);
  });

  it("a line off the contract is an error too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { outcome } = await run([JSON.stringify({ event: "progress", pct: "half" }), DONE]);
    expect(outcome).toEqual({ type: "failed", message: "Réponse illisible du serveur" });
  });

  it("a stream that ends without its result says so", async () => {
    const { outcome } = await run([JSON.stringify({ event: "queued", position: null })]);
    expect(outcome).toEqual({ type: "failed", message: "Réponse incomplète du serveur" });
  });

  it("a refusal before the stream shows the server's detail", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const http = clientSurFetch(() => json({ detail: "Image introuvable" }, 404));
    const outcome = await streamImageEdit(http, "x", BODY, new AbortController().signal, () => undefined);
    expect(outcome).toEqual({ type: "failed", message: "Image introuvable" });
  });

  it("stopping aborts the request mid-stream and ends quietly", async () => {
    const stop = new AbortController();
    let sent: AbortSignal | null | undefined;
    const http = clientSurFetch((_url, init) => {
      sent = init?.signal;
      return ndjson([JSON.stringify({ event: "queued", position: 1 })], init?.signal, true);
    });
    const outcome = streamImageEdit(http, "x", BODY, stop.signal, () => stop.abort());
    expect(await outcome).toEqual({ type: "stopped" });
    expect(sent?.aborted).toBe(true);
  });
});

describe("versions and variants", () => {
  it("a version is posted as a PNG with its parent and the parent's prompt", async () => {
    const { http, appels } = faireClient({
      "POST /api/images": json(storedImage("new", { parent_id: "p" })),
    });
    const r = await saveVersion(http, storedImage("p"), "data:image/png;base64,AAAA");
    expect(r.type).toBe("ok");
    expect(JSON.parse(String(appels[0]?.init?.body))).toEqual({
      image: "data:image/png;base64,AAAA",
      parent_id: "p",
      prompt: "a lantern square",
    });
  });

  it("discarding deletes each variant; a failure is logged and the others still go", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { http, appels } = faireClient({
      "DELETE /api/images/a": json({ ok: true }, 500),
      "DELETE /api/images/b": json({ ok: true }),
    });
    await discardVariants(http, [storedImage("a"), storedImage("b")]);
    expect(appels.map((c) => `${c.init?.method} ${c.url}`)).toEqual([
      "DELETE /api/images/a",
      "DELETE /api/images/b",
    ]);
    expect(warn.mock.calls.some((c) => String(c[0]).includes("AI variant not deleted"))).toBe(true);
  });
});
