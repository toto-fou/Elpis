// SPDX-License-Identifier: MIT
// services/browser/test/handover.integration.test.ts — real built service, Chromium and real sandbox agent: what a session produces goes to the account's /work, its state to the host; a sandbox that does not answer is said.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import { demarrerService, portDe, raisonDeSauter } from "./aides/service.ts";
import type { Service } from "./aides/service.ts";

const SKIP = await raisonDeSauter();
const OWNER = "alice";
const OPTIONS = { skip: SKIP, timeout: 60_000 };

interface Given {
  file: string;
  path: string;
  size: number;
  error?: string;
}
interface Reply {
  session_id: string;
  status: string;
  file: string;
  recordings: Given[];
  downloads: Given[];
  state: { cookies: { name: string; value: string }[] };
  result: unknown;
  file_error: string;
}

let site!: http.Server;
let base = "";
let service!: Service<Reply>;

before(async () => {
  if (SKIP) return;
  site = http.createServer((req, res) => {
    if (req.url === "/file")
      return void res
        .writeHead(200, { "content-disposition": 'attachment; filename="a b.txt"' })
        .end("content");
    res
      .writeHead(200, { "content-type": "text/html", "set-cookie": "kept=yes; Path=/" })
      .end('<title>Site</title><a id="dl" href="/file" download>Get</a>');
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  base = `http://localhost:${portDe(site)}`;
  service = await demarrerService<Reply>();
});
after(async () => {
  await service?.arreter();
  site?.close();
});

async function open(s: Service<Reply>, options: Record<string, unknown> = {}): Promise<string> {
  const r = await s.post("/start", { owner: OWNER, url: base, isolated: true, ...options });
  assert.equal(r.statut, 200, r.texte);
  return r.corps.session_id;
}

test(
  "a HAR and a video go to the account's downloads once the session is closed, a trace when it is exported",
  OPTIONS,
  async () => {
    const session_id = await open(service, { record_har: true, record_video: true, trace: true });
    const trace = await service.post("/trace_export", { owner: OWNER, session_id });
    assert.match(trace.corps.file, new RegExp(`^/work/downloads/alice/trace_${session_id}_\\d+\\.zip$`));
    assert.equal(service.fichier(trace.corps.file).subarray(0, 2).toString(), "PK");
    const { corps } = await service.post("/stop", { owner: OWNER, session_id });
    assert.equal(corps.status, "closed");
    assert.equal(corps.recordings.length, 2, JSON.stringify(corps));
    const given = (ext: string): string => corps.recordings.find((r) => r.file.endsWith(ext))?.path ?? "";
    const [har, video] = [given(".har"), given(".webm")];
    assert.equal(har, `/work/downloads/alice/har_${session_id}.har`);
    assert.ok(JSON.parse(service.fichier(har).toString()).log.entries.length > 0);
    assert.match(video, /^\/work\/downloads\/alice\/.*\.webm$/);
    assert.ok(service.fichier(video).length > 0);
    assert.deepEqual(fs.readdirSync(path.join(service.dossier, "recordings")), []);
  },
);

test(
  "the state of a session is returned to the host, and opens another one where it stopped",
  OPTIONS,
  async () => {
    const session_id = await open(service);
    const { corps } = await service.post("/save_state", { owner: OWNER, session_id });
    assert.deepEqual(
      corps.state.cookies.map((c) => [c.name, c.value]),
      [["kept", "yes"]],
    );
    corps.state.cookies[0]!.value = "resumed";
    const second = await open(service, { url: "about:blank", storage_state: corps.state });
    const again = await service.post("/save_state", { owner: OWNER, session_id: second });
    assert.equal(again.corps.state.cookies[0]!.value, "resumed");
    for (const id of [session_id, second]) await service.post("/stop", { owner: OWNER, session_id: id });
  },
);

test("Chromium dies: the video under way still reaches the account, complete", OPTIONS, async () => {
  const folder = path.join(service.dossier, "work", "downloads", OWNER);
  const videos = (): string[] => fs.readdirSync(folder).filter((f) => f.endsWith(".webm"));
  const before = new Set(videos());
  await open(service, { record_video: true });
  await new Promise((r) => setTimeout(r, 1500));
  for (const pid of execFileSync("pgrep", ["-P", String(service.pid)], { encoding: "utf8" }).split("\n"))
    if (pid && fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("headless"))
      process.kill(Number(pid), 9);
  let video: string | undefined;
  for (const end = Date.now() + 15_000; !video && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 100));
    video = videos().find((f) => !before.has(f));
  }
  assert.ok(video, service.journal());
  // Index (Cues) of a WebM file, written last.
  assert.ok(fs.readFileSync(path.join(folder, video)).includes(Buffer.from([0x1c, 0x53, 0xbb, 0x6b])));
});

test("a trace its account could not get is given again when the session closes", OPTIONS, async () => {
  const session_id = await open(service, { trace: true });
  const folder = path.join(service.dossier, "work", "downloads");
  fs.renameSync(folder, `${folder}.aside`);
  fs.writeFileSync(folder, "a file in the place of the folder");
  const refused = await service.post("/trace_export", { owner: OWNER, session_id });
  assert.equal(refused.statut, 500, refused.texte);
  fs.rmSync(folder);
  fs.renameSync(`${folder}.aside`, folder);
  const { corps } = await service.post("/stop", { owner: OWNER, session_id });
  assert.equal(corps.recordings.length, 1, JSON.stringify(corps));
  assert.equal(service.fichier(corps.recordings[0]!.path).subarray(0, 2).toString(), "PK");
});

test("a subagent's download takes the next free name, next to a file as to a folder", OPTIONS, async () => {
  const folder = path.join(service.dossier, "work", "downloads", "bob");
  fs.mkdirSync(path.join(folder, "a b.txt"), { recursive: true });
  const child = { owner: "s_0123456789abcdef", group: "bob" };
  const { corps } = await service.post("/start", { ...child, url: base, isolated: true });
  const { session_id } = corps;
  const click = await service.post("/action", { ...child, session_id, type: "click", by_css: "#dl" });
  assert.equal(click.corps.downloads[0]!.path, "/work/downloads/bob/a b (1).txt");
  assert.equal(service.fichier(click.corps.downloads[0]!.path).toString(), "content");
  await service.post("/stop", { ...child, session_id });
});

test(
  "a sandbox that stops answering does not hold the session: the file is given up, and said",
  OPTIONS,
  async () => {
    const slow = await demarrerService<Reply>({ env: { PW_AGENT_SILENCE_MS: "500" } });
    try {
      const session_id = await open(slow, { record_har: true });
      process.kill(slow.agent, "SIGSTOP");
      const { corps } = await slow.post("/stop", { owner: OWNER, session_id });
      process.kill(slow.agent, "SIGCONT");
      assert.equal(corps.status, "closed");
      assert.match(
        String(corps.recordings[0]!.error),
        /The sandbox did not answer \(downloads\/alice\/har_.*no answer/,
      );
    } finally {
      await slow.arreter();
    }
  },
);

test(
  "a sandbox that does not answer: the download and the script say it, the session goes on",
  OPTIONS,
  async () => {
    const alone = await demarrerService<Reply>({ env: { ELPIS_AGENT_SOCKET: "/nonexistent/agent.sock" } });
    try {
      const session_id = await open(alone);
      await alone.post("/recorder/start", { owner: OWNER, session_id });
      const click = await alone.post("/action", { owner: OWNER, session_id, type: "click", by_css: "#dl" });
      assert.equal(click.corps.downloads[0]!.file, "a b.txt");
      assert.match(String(click.corps.downloads[0]!.error), /ENOENT/);
      const dump = await alone.get(`/recorder/dump?owner=${OWNER}&session_id=${session_id}`);
      assert.match(dump.corps.file_error, /could not be written/);
      const title = await alone.post("/evaluate", { owner: OWNER, session_id, script: "document.title" });
      assert.equal(title.corps.result, "Site");
    } finally {
      await alone.arreter();
    }
  },
);
