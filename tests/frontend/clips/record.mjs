// SPDX-License-Identifier: MIT
/** tests/frontend/clips/record.mjs — records the help clips (`scenes/*.mjs`) against the real core, in each language with a guide, into docs/media/help/<language>; fails when a clip or a folder is over its budget */
// Usage: node tests/frontend/clips/record.mjs [scene or clip filter] [--lang=fr,en] [--folder=/path] (ELPIS_NODE_MODULES=…/services/browser/node_modules for Playwright)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  backToStart,
  BUDGET,
  clipsFolder,
  folderWeight,
  GUIDE_LANGUAGES,
  inLanguage,
  record,
} from "./lib/recording.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const args = process.argv.slice(2);
const option = (name) => (args.find((a) => a.startsWith(`--${name}=`)) || "").slice(name.length + 3);
const filter = args.find((a) => !a.startsWith("--")) || "";
const languages = option("lang") ? option("lang").split(",") : GUIDE_LANGUAGES;
const files = fs
  .readdirSync(path.join(here, "scenes"))
  .filter((n) => n.endsWith(".mjs"))
  .sort();
const firstLine = (e) => String(e && e.message).split("\n")[0];

// One scene in one language: its stage, then each clip from a clean start; a scene that does not open counts as failed without stopping the others.
async function recordScene(file, tools, folder, seen) {
  const results = [];
  const failed = (name, e) => {
    console.log(`  ✗ ${name}: ${firstLine(e)}`);
    results.push({ name, ok: false });
  };
  let scene;
  try {
    scene = (await import(path.join(here, "scenes", file))).default(tools);
  } catch (e) {
    if (!filter || file.includes(filter)) failed(file, e);
    return results;
  }
  const clips = scene.clips.filter((c) => file.includes(filter) || c.name.includes(filter));
  if (!clips.length) return results;
  console.log(`▶ ${tools.lang} ${file}`);
  let stage;
  try {
    stage = await (scene.open ?? tools.openStage)();
  } catch (e) {
    for (const c of clips) failed(c.name, e);
    return results;
  }
  try {
    for (const clip of clips) {
      if (seen.has(clip.name)) throw new Error(`clip recorded twice: ${clip.name}`);
      seen.add(clip.name);
      try {
        // Scripted answers of a clip that failed on the way are never served to the next one.
        for (const queue of ["file", "titres", "annexes"]) stage.core.llm.etat[queue].length = 0;
        await backToStart(stage);
        await clip.prepare?.(stage);
        results.push(await record(stage.page, clip.name, folder, clip, (tools) => clip.play(stage, tools)));
      } catch (e) {
        failed(clip.name, e);
        const screen = path.join(os.tmpdir(), `elpis-clip-${tools.lang}-${clip.name}.png`);
        await stage.page.screenshot({ path: screen }).then(
          () => console.log(`    screen: ${screen}`),
          () => {},
        );
      }
    }
  } finally {
    await stage.close();
  }
  return results;
}

let failures = 0;
for (const lang of languages) {
  const folder = option("folder") ? path.join(option("folder"), lang) : clipsFolder(lang);
  const tools = inLanguage(lang);
  const seen = new Set();
  const results = [];
  for (const file of files) results.push(...(await recordScene(file, tools, folder, seen)));
  const total = folderWeight(folder);
  const done = results.filter((r) => r.ok).length;
  console.log(
    `\n${lang}: ${done}/${results.length} clips OK — folder: ${(total / 1024).toFixed(0)} KB (limit ${BUDGET.bytesPerLanguage / 1000} KB)\n`,
  );
  if (total > BUDGET.bytesPerLanguage) console.log(`✗ ${lang}: folder over its limit`);
  failures += results.length - done + (results.length ? 0 : 1) + (total > BUDGET.bytesPerLanguage ? 1 : 0);
}
process.exit(failures ? 1 : 0);
