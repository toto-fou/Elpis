// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/drop.test.ts — attachments: a text goes in the message, a document in the sandbox when the message leaves; caps, refusals, chat left meanwhile, drag-and-drop. */
import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Attachment } from "../../../src/features/chat/composer/composer";
import { createChatDrop, MAX_FILES } from "../../../src/features/chat/composer/drop";
import { markDropHandled } from "../../../src/utils/drop";
import { clientSurFetch, json } from "../../aides";

/** Server side of an XHR: gives the status of each request; `hold` keeps it open until it is aborted. */
class Upload {
  static sent: { url: string; size: number }[] = [];
  static answer: (url: string) => number | "hold" = () => 200;
  upload: { onprogress: ((e: object) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  responseText = "{}";
  timeout = 0;
  #url = "";
  open(_method: string, url: string): void {
    this.#url = url;
  }
  send(body: Blob): void {
    Upload.sent.push({ url: this.#url, size: body.size });
    this.upload.onprogress?.({ lengthComputable: true, loaded: body.size / 2, total: body.size });
    const status = Upload.answer(this.#url);
    if (status === "hold") return;
    this.status = status;
    queueMicrotask(() => this.onload?.());
  }
  abort(): void {
    this.onabort?.();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Upload.sent = [];
  Upload.answer = () => 200;
});

function mount(o: { hasTools?: boolean; already?: Attachment[] } = {}) {
  vi.stubGlobal("XMLHttpRequest", Upload);
  const toasts: string[] = [];
  const opened: string[] = [];
  const shown: string[] = [];
  const deleted: string[] = [];
  const attachedFiles = ref<Attachment[]>(o.already ?? []);
  const input = document.createElement("input");
  input.value = "x";
  const d = createChatDrop(
    { ref },
    { attachedFiles },
    {
      http: clientSurFetch(async (url: string) => {
        deleted.push(url);
        return json({});
      }),
      showToast: (m) => toasts.push(m),
      openRefusal: (name) => "no tool: " + name,
      letOpen: (name) => {
        if (o.hasTools !== false) opened.push(name);
        return o.hasTools !== false;
      },
      openInEditor: (path) => shown.push(path),
      fileInput: ref(input),
    },
  );
  const add = async (...files: File[]): Promise<void> => {
    const n = attachedFiles.value.length + toasts.length;
    d.handleFileUpload({ target: { files } });
    if (files.length)
      await vi.waitFor(() => expect(attachedFiles.value.length + toasts.length).toBeGreaterThan(n));
    await new Promise((ok) => setTimeout(ok, 5));
  };
  return { d, attachedFiles, toasts, opened, shown, deleted, input, add };
}

const pdf = (name = "contract.pdf"): File =>
  new File(["%PDF-1.7\n1 0 obj"], name, { type: "application/pdf" });
const long = (name: string): File => new File(["line\n".repeat(30_000)], name, { type: "text/plain" });
const paths = (): (string | null)[] =>
  Upload.sent.map((s) => new URL(s.url, "http://x").searchParams.get("path"));

describe("a click on an attached file", () => {
  it("opens it when it is in the sandbox: a mention, or a file already written there; nothing else", async () => {
    const m = mount({ already: [{ name: "docs/a.md", isMention: true, content: "x" }] });
    await m.add(pdf());
    await m.add(new File(["x"], "n.md"));
    [0, 1, 2, 9].forEach((i) => m.d.openAttachedFile(i));
    expect(m.shown).toEqual(["docs/a.md"]);
    await m.d.storeFiles("c1");
    m.d.openAttachedFile(1);
    expect(m.shown).toEqual(["docs/a.md", m.attachedFiles.value[1]?.path]);
  });
});

describe("files added to the message", () => {
  it("a short text goes in the message, a picture is shown, a document or a long text waits for the sandbox", async () => {
    const m = mount();
    await m.add(
      new File(["# Notes"], "n.md"),
      new File(["x"], "p.png", { type: "image/png" }),
      pdf(),
      long("big.csv"),
    );
    await vi.waitFor(() => expect(m.attachedFiles.value).toHaveLength(4));
    const by = (name: string) => m.attachedFiles.value.find((x) => x.name === name);
    expect(by("n.md")).toMatchObject({ content: "# Notes" });
    expect(by("p.png")).toMatchObject({ isImage: true, content: "data:image/png;base64,eA==" });
    expect(by("contract.pdf")).toMatchObject({ size: 16, file: expect.any(File) as File });
    expect(by("contract.pdf")?.content).toBeUndefined();
    expect(by("big.csv")?.content).toBeUndefined();
    expect(m.opened.sort()).toEqual(["big.csv", "contract.pdf"]);
    expect([m.toasts, m.input.value]).toEqual([[], ""]);
  });

  it("without a tool to open them: a document is refused and said, a long text goes in the message", async () => {
    const m = mount({ hasTools: false });
    await m.add(pdf());
    await m.add(long("big.csv"));
    expect(m.toasts).toEqual(["no tool: contract.pdf"]);
    expect(m.attachedFiles.value.map((x) => [x.name, x.content?.length])).toEqual([["big.csv", 150_000]]);
  });

  it.each(["a.doc", "a.DOT", "a.xls", "a.xlt", "a.ppt", "a.pot", "a.pps"])(
    "%s, an Office format before 2007, is refused: it goes directly in the sandbox",
    async (name) => {
      const m = mount();
      await m.add(new File(["x"], name));
      expect(m.toasts).toEqual([
        `${name} : ancien format Office non pris en charge. Déposez-le directement dans votre sandbox.`,
      ]);
      expect([m.attachedFiles.value, m.opened]).toEqual([[], []]);
    },
  );

  it("ten files at most; a picture too large is refused; a read that ends in another chat adds nothing", async () => {
    const m = mount();
    const picture = new File(["x"], "g.png", { type: "image/png" });
    Object.defineProperty(picture, "size", { value: 16 * 1024 * 1024 });
    await m.add(picture);
    expect(m.toasts).toEqual(["g.png (16 Mo) dépasse la limite (15 Mo)"]);
    await m.add(...Array.from({ length: 11 }, (_, i) => new File(["x"], `f${i}.txt`)));
    await vi.waitFor(() => expect(m.attachedFiles.value).toHaveLength(MAX_FILES));
    expect(m.toasts[1]).toContain("1 fichier");
    m.attachedFiles.value = [];
    m.d.handleFileUpload({ target: { files: [new File(["x"], "late.txt")] } });
    m.attachedFiles.value = [];
    await new Promise((ok) => setTimeout(ok, 20));
    expect(m.attachedFiles.value).toEqual([]);
  });
});

describe("files written in the sandbox when the message leaves", () => {
  it("each one in the folder of its chat, then of its message, two of the same name side by side; only once", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 27, 9, 5, 7) });
    const m = mount();
    await m.add(pdf(), pdf());
    await vi.waitFor(() => expect(m.attachedFiles.value).toHaveLength(2));
    expect(await m.d.storeFiles("c1")).toBe(true);
    const folder = "attachments/c1/2026-12-27_09-05-07";
    expect(paths()).toEqual([`${folder}/contract.pdf`, `${folder}/contract (2).pdf`]);
    expect(m.attachedFiles.value.map((x) => [x.path, x.progress])).toEqual(
      paths().map((p) => [p, undefined]),
    );
    expect(await m.d.storeFiles("c1")).toBe(true);
    expect([Upload.sent.length, m.d.isStoring.value]).toEqual([2, false]);
  });

  it("a refusal says why and keeps the message in the composer", async () => {
    const m = mount();
    await m.add(pdf());
    Upload.answer = () => 413;
    expect(await m.d.storeFiles("c1")).toBe(false);
    Upload.answer = () => 500;
    expect(await m.d.storeFiles("c1")).toBe(false);
    expect(m.toasts).toEqual([
      "contract.pdf : plus assez de place dans votre sandbox",
      "contract.pdf n'a pas pu être envoyé. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    ]);
    expect(m.attachedFiles.value).toHaveLength(1);
  });

  it("a file taken off, or a chat left, stops the transfer and removes what it wrote", async () => {
    const m = mount();
    await m.add(pdf());
    Upload.answer = () => "hold";
    const aborted = vi.spyOn(Upload.prototype, "abort");
    const done = m.d.storeFiles("c1");
    await vi.waitFor(() => expect(m.attachedFiles.value[0]?.progress).toBe(50));
    expect(m.d.isStoring.value).toBe(true);
    m.d.removeAttachedFile(0);
    expect(await done).toBe(false);
    expect(aborted).toHaveBeenCalledOnce();
    expect(m.deleted).toHaveLength(1);
    expect(m.toasts).toEqual([]);
  });
});

it("drag-and-drop: veil over files only, entries counted, a drop on the file tree not taken twice", async () => {
  const m = mount();
  const event = (types: string[], files: File[] = []) =>
    ({
      dataTransfer: { types, files, dropEffect: "" },
      target: document.body,
      preventDefault: vi.fn(),
    }) as unknown as DragEvent;
  m.d.handleChatDragEnter(event(["text/plain"]));
  expect(m.d.chatDragOver.value).toBe(false);
  m.d.handleChatDragEnter(event(["Files"]));
  m.d.handleChatDragEnter(event(["Files"]));
  m.d.handleChatDragLeave(event(["Files"]));
  expect(m.d.chatDragOver.value).toBe(true);
  m.d.handleChatDragLeave(event(["Files"]));
  expect(m.d.chatDragOver.value).toBe(false);
  vi.useFakeTimers({ toFake: ["Date"] });
  markDropHandled();
  m.d.handleChatDrop(event(["Files"], [new File(["x"], "a.txt")]));
  vi.advanceTimersByTime(300);
  m.d.handleChatDrop(event(["Files"], [new File(["x"], "b.txt")]));
  await vi.waitFor(() => expect(m.attachedFiles.value.map((x) => x.name)).toEqual(["b.txt"]));
});
