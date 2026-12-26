// SPDX-License-Identifier: MIT
/** tests/frontend/clips/contact-sheet.mjs — contact sheet of clips (n frames spread over each one, a row per clip) to judge framing, legibility and language without a video player */
// Usage: node tests/frontend/clips/contact-sheet.mjs <sheet.png> <clip.webm>… [--frames=4] [--width=960]
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const number = (name, fallback) =>
  Number((args.find((a) => a.startsWith(`--${name}=`)) || "").split("=")[1] || fallback);
const [sheet, ...clips] = args.filter((a) => !a.startsWith("--"));
const n = number("frames", 4);
const width = number("width", 960);
if (!sheet || !clips.length) {
  console.error("usage: contact-sheet.mjs <sheet.png> <clip.webm>… [--frames=4] [--width=960]");
  process.exit(2);
}

const inputs = [];
const rows = clips.map((clip, row) => {
  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", clip],
    { encoding: "utf8" },
  );
  const total = Number(probe.stdout.trim());
  if (!total) {
    console.error(`unreadable: ${clip}`);
    process.exit(1);
  }
  const picked = Array.from({ length: n }, (_, i) => Math.round((i * (total - 1)) / Math.max(1, n - 1)));
  inputs.push("-i", clip);
  return `[${row}:v]select='${picked.map((i) => `eq(n\\,${i})`).join("+")}',scale=${width}:-2,tile=${n}x1[r${row}]`;
});
const stack =
  clips.length > 1
    ? `;${clips.map((_, i) => `[r${i}]`).join("")}vstack=inputs=${clips.length}[out]`
    : ";[r0]null[out]";
const r = spawnSync(
  "ffmpeg",
  [
    "-v",
    "error",
    "-y",
    ...inputs,
    "-filter_complex",
    rows.join(";") + stack,
    "-map",
    "[out]",
    "-frames:v",
    "1",
    sheet,
  ],
  { encoding: "utf8" },
);
if (r.status !== 0) {
  console.error(r.stderr);
  process.exit(1);
}
console.log(`${sheet}: ${clips.length} clip(s), ${n} frames each`);
