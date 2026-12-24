// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/trames-archive.test.ts — the archive frames are read the same whatever the blocks the socket delivers, a frame held in one block is a view of it, and a frame across blocks is copied once. */
import { describe, expect, it } from "vitest";

import { AgentError, archiveFrames } from "../../src/files";

function trame(genre: string, corps: Buffer): Buffer {
  const tete = Buffer.alloc(5);
  tete.write(genre, 0, "latin1");
  tete.writeUInt32BE(corps.length, 1);
  return Buffer.concat([tete, corps]);
}

async function* en(blocs: readonly Buffer[]): AsyncGenerator<Uint8Array> {
  for (const b of blocs) yield b;
}

async function lire(blocs: readonly Buffer[], maxi = 1 << 30): Promise<[string, Buffer][]> {
  const sortie: [string, Buffer][] = [];
  for await (const t of archiveFrames(en(blocs), maxi)) sortie.push(t);
  return sortie;
}

/** Deterministic cuts (a small linear congruential generator): the same blocks on every run. */
function decouper(flux: Buffer, graine: number, max: number): Buffer[] {
  const blocs: Buffer[] = [];
  let x = graine;
  for (let i = 0; i < flux.length;) {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    const n = 1 + (x % max);
    blocs.push(flux.subarray(i, i + n));
    i += n;
  }
  return blocs;
}

describe("tramesArchive", () => {
  const framesOf = (length: number): [string, Buffer][] => [
    ["J", Buffer.from('{"start":true}')],
    ["D", Buffer.alloc(0)],
    ["D", Buffer.from(Array.from({ length }, (_, i) => (i * 7) % 251))],
    ["J", Buffer.from('{"progress":true}')],
    ["D", Buffer.from("tail")],
    ["J", Buffer.from('{"done":true}')],
  ];
  const streamOf = (frames: [string, Buffer][]): Buffer => Buffer.concat(frames.map(([g, c]) => trame(g, c)));
  const flux = streamOf(framesOf(300_000));

  it("gives the same frames for any cut of the stream", async () => {
    for (const [graine, max, length] of [
      [1, 1, 5000],
      [2, 7, 5000],
      [3, 4096, 300_000],
      [4, 65_536, 300_000],
      [5, 1 << 20, 300_000],
    ] as const) {
      const frames = framesOf(length);
      expect(await lire(decouper(streamOf(frames), graine, max)), `cut ${graine}/${max}`).toEqual(frames);
    }
  });

  it("gives a frame held in one block as a view of that block, and copies one across blocks once", async () => {
    const corps = Buffer.alloc(5000, 0x61);
    const bloc = Buffer.concat([trame("D", corps), trame("D", corps)]);
    const vues = await lire([bloc]);
    expect(vues.map(([, c]) => c.buffer === bloc.buffer)).toEqual([true, true]);
    const coupe = await lire([bloc.subarray(0, 8), bloc.subarray(8)]);
    expect(coupe.map(([, c]) => c.equals(corps))).toEqual([true, true]);
    // The copy has its own memory, outside Node's shared pool (64 KiB under Node 24) it would keep alive.
    expect(coupe[0]?.[1].buffer.byteLength).toBe(5000);
  });

  it("refuses a stream cut inside a header or a body, and data beyond the limit", async () => {
    await expect(lire([flux.subarray(0, 3)])).rejects.toThrow(
      new AgentError("bad_response", "trame tronquée"),
    );
    await expect(lire([flux.subarray(0, flux.length - 1)])).rejects.toThrow("trame tronquée");
    await expect(lire([flux], 100_000)).rejects.toThrow("archive de plus de 100000 octets");
  });
});
