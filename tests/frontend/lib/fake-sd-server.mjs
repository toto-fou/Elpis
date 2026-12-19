// SPDX-License-Identifier: MIT
/** tests/frontend/lib/fake-sd-server.mjs — fake stable-diffusion.cpp `sd-server` (/sdcpp/v1): capabilities of an edit model, jobs held by a barrier, one plain colour per image of a batch. */
import http from "node:http";
import zlib from "node:zlib";

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
}

/** RGB PNG of `width × height`; `colorAt(x, y)` gives each pixel. */
export function makePng(width, height, colorAt) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set(colorAt(x, y), y * (1 + width * 3) + 1 + x * 3);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function readJson(req) {
  let text = "";
  for await (const part of req) text += part;
  return JSON.parse(text);
}

/** An image engine, or a video engine when `video` gives the WebM file of its jobs. `requests`: the bodies of the jobs; `cancelled`: the ids cancelled; `hold()`: jobs stay queued until the function it returns is called; `silence()`: the capabilities are not answered until then. */
export async function startFakeSdServer({ colors = [], video = null }) {
  const mode = video ? "vid_gen" : "img_gen";
  const state = { requests: [], cancelled: [] };
  let held = false;
  let spoken = Promise.resolve();
  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const url = req.url.split("?")[0];
    if (req.method === "GET" && url === "/sdcpp/v1/capabilities") {
      await spoken;
      return reply(200, {
        model: { name: "fake-edit-model.gguf", stem: "fake-edit-model" },
        limits: { max_batch_count: 8, max_height: 4096, max_width: 4096, min_height: 64, min_width: 64 },
        current_mode: mode,
        defaults_by_mode: { [mode]: { fps: 24 } },
        features_by_mode: { [mode]: { init_image: true, mask_image: !video, ref_images: !video } },
      });
    }
    if (req.method === "POST" && url === `/sdcpp/v1/${mode}`) {
      state.requests.push(await readJson(req));
      return reply(202, { id: `job-${state.requests.length}` });
    }
    const job = /^\/sdcpp\/v1\/jobs\/job-(\d+)(\/cancel)?$/.exec(url);
    if (!job) return reply(404, {});
    if (job[2]) {
      state.cancelled.push(`job-${job[1]}`);
      return reply(200, {});
    }
    if (held) return reply(200, { status: "queued", queue_position: 1 });
    const { width, height, batch_count: count, fps, video_frames } = state.requests[Number(job[1]) - 1];
    if (video)
      return reply(200, {
        status: "completed",
        result: { b64_json: video.toString("base64"), mime_type: "video/webm", fps, frame_count: video_frames },
      });
    return reply(200, {
      status: "completed",
      result: {
        images: Array.from({ length: count }, (_, index) => ({
          index,
          b64_json: makePng(width, height, () => colors[index % colors.length]).toString("base64"),
        })),
      },
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    hold() {
      held = true;
      return () => {
        held = false;
      };
    },
    silence() {
      let speak;
      spoken = new Promise((resolve) => (speak = resolve));
      return speak;
    },
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
