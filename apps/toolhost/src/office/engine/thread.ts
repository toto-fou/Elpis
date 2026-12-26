// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/engine/thread.ts — a thread of the Office engine: one call after another, and the host asked for the files of the workspace. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { getHeapStatistics } from "node:v8";
import { parentPort, workerData } from "node:worker_threads";
import type { MessagePort } from "node:worker_threads";

import { isErrno, warnThrottled } from "@elpis/common";
import { Notes, OfficeError } from "@elpis/office";
import type { Context, Fields, Plotter } from "@elpis/office";

import { CALLS } from "./calls";
import type { EngineCall, Made } from "./calls";
import { fromFault, toFault } from "./messages";
import type { FromThread, ThreadData, ToThread } from "./messages";

/** Above this heap once a call is over, the thread is not worth keeping. */
const HEAP_KEPT = 256 * 1024 * 1024;

/** A chart as the chart tools stored it; undefined when there is none. */
function chartIn(folder: string, id: string): Fields | undefined {
  try {
    return JSON.parse(readFileSync(path.join(folder, `${id}.json`), "utf8")) as Fields;
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined;
    warnThrottled(`office: reading the chart ${id}`, error);
    throw new OfficeError(`chart !${id} exists but cannot be read`, {
      code: "chart_unreadable",
      fix: "draw it again with its chart_* tool, and use the new id",
    });
  }
}

let draw: Plotter | undefined;

/** Draws with the library of the chat, loaded when a first chart needs it. */
const plotterIn =
  (file: string): Plotter =>
  (task) => {
    try {
      draw ??= (createRequire(import.meta.url)(file) as { renderOne: Plotter }).renderOne;
    } catch (error) {
      warnThrottled("office: loading the library that draws charts", error);
      return { error: "the library that draws it is missing on the server" };
    }
    return draw(task);
  };

/** Bytes that leave the thread without a copy; those of a buffer shared with others are copied first. */
const movable = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
  bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer
    ? (bytes as Uint8Array<ArrayBuffer>)
    : new Uint8Array(bytes);

function serve(port: MessagePort, { plotter }: ThreadData): void {
  const plot = plotterIn(plotter);
  const asked = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  let last = 0;
  const say = (message: FromThread, moved: ArrayBuffer[] = []): void => {
    port.postMessage(message, moved);
  };
  const ask = <Value>(what: "file" | "picture", name: string): Promise<Value> =>
    new Promise((resolve, reject) => {
      last += 1;
      asked.set(last, { resolve, reject });
      say({ type: "ask", id: last, what, path: name });
    });
  const run = async (call: EngineCall): Promise<void> => {
    const notes = new Notes();
    const context: Context = {
      now: new Date(),
      plain: call.plain,
      chart: (id) => chartIn(call.charts, id),
      picture: (name) => ask("picture", name),
      file: (name) => ask("file", name),
      plot,
    };
    try {
      const { answer, bytes }: Made = await CALLS[call.tool](call, context, notes);
      const { fixes, warnings } = notes;
      const isHeavy = getHeapStatistics().used_heap_size > HEAP_KEPT;
      const file = bytes && movable(bytes);
      const made = file ? { answer, bytes: file } : { answer };
      say({ type: "made", made, isHeavy, fixes, warnings }, file ? [file.buffer] : []);
    } catch (error) {
      const { fixes, warnings } = notes;
      say({ type: "failed", fault: toFault(error), fixes, warnings });
    }
  };
  port.on("message", (message: ToThread) => {
    if (message.type === "call") {
      void run(message.call);
      return;
    }
    const waiting = asked.get(message.id);
    asked.delete(message.id);
    if (message.type === "refused") waiting?.reject(fromFault(message.fault));
    else waiting?.resolve(message.value as never);
  });
}

const data = workerData as ThreadData | null;
if (parentPort && data?.elpis === "office") serve(parentPort, data);
