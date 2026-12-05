// SPDX-License-Identifier: MIT
/** apps/toolhost/test/terminal-frames-characterization.test.ts — the control frames of the terminal page on the WebSocket, form by form beyond the recorded vectors: which name of the verb is read, which sizes resize the PTY, what a frame that is no object does. */
import { tmpdir } from "node:os";

import { Journal } from "@elpis/http";
import { describe, expect, it } from "vitest";

import { Terminal, Terminaux } from "../src/terminal/pty";
import { boucleWs, tamponner } from "../src/terminal/ws";
import { FausseSocket, FauxPty } from "./terminal-aides";

/** Frames the loop sent after `hello`, the last size given to the PTY, the close code and the warnings logged. */
async function loop(messages: readonly string[]): Promise<{
  frames: unknown[];
  size: number[] | null;
  closed: number | null;
  warnings: string[];
}> {
  const lines: string[] = [];
  const journal = new Journal({ niveau: "trace", sortie: (l) => lines.push(l) });
  const pty = new FauxPty();
  const term = new Terminal(pty.commeIPty(), 7, "s1", tmpdir(), "elpis-sb-x");
  const socket = new FausseSocket();
  const tampon = tamponner(socket.commeWs());
  for (const m of messages) socket.recevoir(m, false);
  const run = boucleWs(
    socket.commeWs(),
    term,
    { terminaux: new Terminaux({ journal }), base: () => Promise.reject(new Error("no base")), journal },
    tampon,
  );
  await new Promise((done) => setTimeout(done, 20));
  const closed = socket.ferme;
  socket.fermeParLeClient(1000);
  await run;
  const last = pty.tailles.at(-1);
  return {
    frames: socket.textes().slice(1),
    size: last === undefined ? null : [last[0], last[1]],
    closed,
    warnings: lines.filter((l) => l.includes("WARN")).map((l) => l.slice(l.indexOf("[PTY-WS]"))),
  };
}

const PONG = [{ type: "pong" }];

// prettier-ignore
const FRAMES: [message: string, frames: unknown[], size: number[] | null][] = [
  ['{"op": "ping"}', PONG, null],
  ['{"op": "ping", "rows": "x"}', PONG, null],
  ['{"op": "resize", "rows": 30, "cols": 100, "extra": 1}', [], [30, 100]],
  ['{"op": "resize", "rows": 30}', [], [30, 80]],
  ['{"op": "resize", "cols": 100}', [], [24, 100]],
  ['{"op": "resize", "rows": 30.0, "cols": 100}', [], [30, 100]],
  ['{"op": "resize", "rows": -2, "cols": 0}', [], [1, 1]],
  ['{"op": "resize", "rows": 1e300, "cols": 3}', [], null],
  ['{"op": "resize", "rows": 30, "cols": "x"}', [], null],
  ['{"op": "resize", "rows": [30], "cols": 3}', [], null],
  ['{"op": "resize", "rows": {}, "cols": 3}', [], null],
  ['{"op": "ping", "type": "resize", "rows": 4, "cols": 5}', PONG, null],
  // behaviour change: `type` is no longer read for a null or empty `op` (no released page wrote it)
  ['{"op": null, "type": "resize", "rows": 4, "cols": 5}', [], null],
  ['{"op": "", "type": "resize", "rows": 4, "cols": 5}', [], null],
  ['{"type": "ping"}', [], null],
  ['{"op": "Resize"}', [], null],
  // behaviour change: a size written as text or as a boolean, or a verb that is not text, makes no frame (was read by Python's int() and truthiness)
  ['{"op": "resize", "rows": " 12 ", "cols": "+3"}', [], null],
  ['{"op": "resize", "rows": "1_2", "cols": 3}', [], null],
  ['{"op": "resize", "rows": "\u0661\u0662", "cols": 3}', [], null],
  ['{"op": "resize", "rows": false, "cols": 3}', [], null],
  ['{"op": false, "type": "ping"}', [], null],
  ['{"op": {}, "type": "ping"}', [], null],
  ['{"op": 5, "type": "ping"}', [], null],
  ['{"op": ["ping"], "type": "ping"}', [], null],
  ['{"op": true, "type": "ping"}', [], null],
];

/** Behaviour change: the warning names the JSON kind in plain English (it was Python's error text); the socket still closes with 1000. */
const notObject = (kind: string): string =>
  `[PTY-WS] control frame is not a JSON object (${kind}): connection closed`;

// prettier-ignore
const NOT_OBJECTS: [message: string, warning: string][] = [
  ["[1, 2]", notObject("array")], ['"ping"', notObject("string")], ["null", notObject("null")],
  ["42", notObject("number")], ["4.5", notObject("number")], ["true", notObject("boolean")],
];

describe("terminal control frames", () => {
  it.each(FRAMES)("%s", async (message, frames, size) => {
    expect(await loop([message])).toMatchObject({ frames, size, closed: null });
  });

  it.each(NOT_OBJECTS)("%s closes the socket with a warning", async (message, warning) => {
    expect(await loop([message, '{"op": "ping"}'])).toEqual({
      frames: [],
      size: null,
      closed: 1000,
      warnings: [warning],
    });
  });

  it("text that is not JSON is ignored, the next frame is read", async () => {
    expect(await loop(["not json", '{"op": "ping"}'])).toMatchObject({ frames: PONG, closed: null });
  });
});
