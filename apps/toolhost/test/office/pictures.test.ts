// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/pictures.test.ts — pictures as an Office file can hold them, whatever the camera or the program they come from. */
import { crc32 } from "node:zlib";

import { imageView } from "@elpis/images";
import { describe, expect, it } from "vitest";

import { toPicture } from "../../src/mcp/office/pictures";

/** 2 × 1 pixels in each format. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR42mM4IScnJ3cCAAcjAglX6bIeAAAAAElFTkSuQmCC",
  "base64",
);
const GIF = Buffer.from("R0lGODlhAgABAIAAAP8AAAAA/ywAAAAAAgABAAACAkQKADs=", "base64");
/** One pixel. */
const WEBP = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");

/** The same photograph, held upright by the camera: the tag that says so follows the first two bytes. */
function turned(jpeg: Buffer): Buffer {
  const tag = Buffer.from(
    "Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0",
    "latin1",
  );
  const head = Buffer.from([0xff, 0xe1, 0, tag.length + 2]);
  return Buffer.concat([jpeg.subarray(0, 2), head, tag, jpeg.subarray(2)]);
}

describe("a picture", () => {
  it("that Office can show is placed as it is", async () => {
    expect(await toPicture(PNG)).toEqual({ bytes: PNG, extension: "png", width: 2, height: 1 });
    expect(await toPicture(GIF)).toEqual({ bytes: GIF, extension: "gif", width: 2, height: 1 });
  });

  it("that Office cannot show, or would show lying, is made anew", async () => {
    expect(await toPicture(WEBP)).toMatchObject({ extension: "jpeg", width: 1, height: 1 });
    const jpeg = Buffer.from((await imageView(PNG)).jpeg);
    expect(await toPicture(jpeg)).toMatchObject({ bytes: jpeg, width: 2, height: 1 });
    expect(await toPicture(turned(jpeg))).toMatchObject({ extension: "jpeg", width: 1, height: 2 });
  });

  it("that is something else is told in words", async () => {
    expect(await toPicture(Buffer.from("<svg/>"))).toBe("is not a PNG, JPEG, GIF or WebP file");
    const empty = Buffer.from(GIF).fill(0, 6, 10);
    for (const cut of [PNG.subarray(0, 20), GIF.subarray(0, 6), empty])
      expect(await toPicture(cut)).toBe("cannot be read");
    const [png, gif] = [Buffer.from(PNG), Buffer.from(GIF)];
    png.writeUInt32BE(8_000, 16);
    png.writeUInt32BE(6_000, 20);
    png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
    gif.fill(0xff, 6, 10);
    for (const vast of [png, gif]) expect(await toPicture(vast)).toBe("is too large");
  });
});
