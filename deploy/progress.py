# SPDX-License-Identifier: MIT
"""deploy/progress.py — install.sh output to the terminal: copied byte for byte, or a progress screen (steps, bar, last lines) between its "== ... == [key]" markers."""
from __future__ import annotations

import argparse
import hmac
import logging
import os
import re
import select
import signal
import sys
import termios
import time
from collections import deque
from pathlib import Path
from typing import Deque, List, Optional, Tuple

# Appended last: the standard library wins (deploy/ belongs to the account of the application being installed).
sys.path.append(str(Path(__file__).resolve().parent))
import tui as T  # noqa: E402

log = logging.getLogger("elpis.deploy")

MARKER = re.compile(r"== ((?:(?!== ).)*) == \[([0-9a-f]{16})\]$")
PLAN, STEP = re.compile(r"Steps: (.*)"), re.compile(r"Step: (.*)")
PAUSE, END = re.compile(r"Question on screen \((\d+)\)"), re.compile(r"End \((\d+)\)")
CONTINUE, SUMMARY, TEXT = "Installation continues", "Summary", re.compile(r"Text \((\d+)\)")
ALERT = re.compile(r"\[ *(warn|error) *\]")
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
MAX_LINE = 65536


def duration(s: float) -> str:
    """Readable duration: 38 s, 2 min 05 s, 1 h 03 min."""
    s = int(s)
    if s < 60:
        return f"{s} s"
    if s < 3600:
        return f"{s // 60} min {s % 60:02d} s"
    return f"{s // 3600} h {s % 3600 // 60:02d} min"


def visible(line: bytes) -> str:
    """Displayed text of a line: no escape sequences, after its last carriage return, tabs as spaces."""
    return ANSI.sub("", line.decode("utf-8", "replace")).rstrip("\r").rsplit("\r", 1)[-1].expandtabs(4)


def read_ack_file(directory: str, name: str) -> str:
    try:
        return Path(directory, name).read_text(encoding="utf-8").strip() if directory else ""
    except (OSError, UnicodeDecodeError):
        return ""


class Step:
    def __init__(self, name: str) -> None:
        self.name, self.state, self.start, self.end, self.alerts = name, "waiting", 0.0, 0.0, 0


class Progress:
    """install.sh stream: copied (copy), drawn on /dev/tty (screen, summary) or held while a question is open (pause)."""

    def __init__(self, log_path: str, ack_dir: str) -> None:
        self.log_path, self.ack_dir = log_path, ack_dir
        self.key = read_ack_file(ack_dir, "key")       # no readable key, no marker: everything is copied
        self.mode = "copy"
        self.fallback = False                          # no screen possible: lines are copied, markers still applied
        self.steps: List[Step] = []
        self.current: Optional[Step] = None
        self.lines: Deque[bytes] = deque(maxlen=400)
        self.summary: List[bytes] = []
        self.start = 0.0
        self.term: Optional[T.Terminal] = None
        self.g, self.color, self.unicode = T.Glyphs(True), "NO_COLOR" not in os.environ, True
        self.pending = b""
        self.drawn, self.dirty = 0.0, True

    # ── stream ───────────────────────────────────────────────────────────────
    def feed(self, d: bytes) -> None:
        """Handles complete lines; a line end that may not be a marker is copied at once (prompt); at most MAX_LINE bytes wait."""
        d, self.pending = self.pending + d, b""
        *complete, tail = d.split(b"\n")
        for line in complete:
            self.line(line)
        if not tail:
            return
        if self.copying() and not b"== ".startswith(tail[:3]):
            self.emit(tail)
        elif len(tail) > MAX_LINE:
            self.line(tail)
        else:
            self.pending = tail

    def copying(self) -> bool:
        return self.mode == "copy" or (self.fallback and self.mode != "pause")

    def marker(self, line: bytes) -> Optional[Tuple[bytes, str]]:
        """Marker of this installation (its key) at the end of a line, even after an unfinished line (progress bar): (line start, content), else None."""
        if not self.key or b"== " not in line:
            return None
        m = MARKER.search(visible(line))
        if not m or not hmac.compare_digest(m.group(2), self.key):
            return None
        i = line.rfind(m.group(0).encode())
        return (line[:i] if i > 0 else b""), m.group(1)

    def line(self, line: bytes) -> None:
        """One line: marker applied (the start of an unfinished line kept as text), else copied or held for the screen."""
        found = self.marker(line)
        if found is None:
            return self.text(line)
        head, r = found
        if head.strip(b"\r"):
            self.text(head)
        if m := PLAN.fullmatch(r):
            return self.set_plan([n for n in m.group(1).split(" | ") if n])
        if self.mode == "copy":
            return None
        if m := STEP.fullmatch(r):
            return self.begin_step(m.group(1))
        if m := PAUSE.fullmatch(r):
            self.leave_screen()
            self.mode = "pause"
            return self.acknowledge(m.group(1))
        if r == CONTINUE:
            self.mode = "screen"
            return self.enter_screen()
        if m := TEXT.fullmatch(r):
            self.to_text()
            return self.acknowledge(m.group(1))
        if r == SUMMARY:
            self.finish_current("ok")
            self.mode = "summary"
        elif m := END.fullmatch(r):
            self.finish(failed=self.mode != "summary")
            self.acknowledge(m.group(1))
        return None

    def text(self, line: bytes) -> None:
        if self.mode == "copy":
            return self.emit(line + b"\n")
        (self.summary if self.mode == "summary" else self.lines).append(line)
        if self.current and ALERT.match(visible(line)):
            self.current.alerts += 1
        if self.copying():
            self.emit(line + b"\n")
        self.dirty = True
        return None

    def emit(self, d: "bytes | str") -> None:
        """To the terminal: bytes as they are, text in the terminal encoding (unencodable character replaced)."""
        if isinstance(d, str):
            d = d.encode(sys.stdout.encoding or "utf-8", "replace")
        try:
            sys.stdout.buffer.write(d)
            sys.stdout.buffer.flush()
        except (OSError, ValueError):
            pass

    def acknowledge(self, n: str) -> None:
        """Marker install.sh waits for: file ack-N in its directory."""
        if self.ack_dir:
            try:
                Path(self.ack_dir, f"ack-{n}").touch()
            except OSError:
                pass

    # ── steps ────────────────────────────────────────────────────────────────
    def set_plan(self, plan: List[str]) -> None:
        """Plan announced: screen opened; plan revised (settings changed on the way): steps already started kept."""
        previous = {s.name: s for s in self.steps}
        self.steps = [previous.get(n) or Step(n) for n in plan]
        self.steps += [s for s in previous.values() if s not in self.steps and s.start]
        self.log_path = read_ack_file(self.ack_dir, "log") or self.log_path
        self.dirty = True
        if self.mode == "copy":
            self.start, self.mode = time.monotonic(), "screen"
            self.enter_screen()

    def begin_step(self, name: str) -> None:
        """Next step: the current one finished, the plan steps passed without a marker marked skipped."""
        self.finish_current("ok")
        step = next((x for x in self.steps if x.name == name), None)
        if step is None:
            step = Step(name)
            self.steps.append(step)
        for before in self.steps[:self.steps.index(step)]:
            if before.state == "waiting":
                before.state = "skipped"
        step.state, step.start = "running", time.monotonic()
        self.current = step
        self.lines.clear()
        self.dirty = True
        if self.fallback:
            self.emit(T.render_line([(f"── {name} ──", "b")], 200, self.color) + "\n")

    def finish_current(self, state: str) -> None:
        if self.current and self.current.state == "running":
            self.current.state, self.current.end = state, time.monotonic()
        self.current = None if state == "ok" else self.current

    def to_text(self) -> None:
        """The rest as text (nothing erases it, even on a terminal without alternate screen): screen left, past steps left to the terminal."""
        if self.fallback:
            return
        self.leave_screen()
        self.fallback = True
        self.emit("\n" + "\n".join(self.recap(200, frozen=True)) + "\n\n")

    def finish(self, failed: bool) -> None:
        """End of tracking: screen left; the steps then the summary go to the terminal, or on failure the last lines and the log path."""
        if failed:
            self.finish_current("failed")
        self.leave_screen()
        if self.steps and not self.fallback:
            self.emit("\n" + "\n".join(self.recap(200, frozen=True)) + "\n")
        if not self.fallback:
            if failed:
                self.emit(b"\n" + b"\n".join(list(self.lines)[-30:] + ([self.pending] if self.pending else [])) + b"\n")
                if self.log_path:
                    self.emit(f"\n  Full log: {self.log_path}\n")
            elif self.summary:
                self.emit(b"\n".join(self.summary) + b"\n")
        self.steps, self.current, self.mode = [], None, "copy"

    def recap(self, w: int, frozen: bool = False) -> List[str]:
        """Steps, one per line: icon, name, duration, warnings; frozen: for the terminal (running step marked, no spinner)."""
        out = []
        for s in self.steps:
            icon, style = self.icon(s, frozen)
            end = s.end or time.monotonic()
            elapsed = duration(end - s.start) if s.start else ""
            alert = f"   {s.alerts} warning{'s' if s.alerts > 1 else ''}" if s.alerts else ""
            out.append(T.render_line([(f"  {icon} ", style), (f"{s.name:<30} ", "" if s.start else "d"),
                                      (elapsed, "d"), (alert, "w")], w, self.color))
        return out

    def icon(self, s: Step, frozen: bool = False) -> Tuple[str, str]:
        g = self.g
        if s.state == "running":
            return ("▸" if self.unicode else ">") if frozen else g.spin[int(time.monotonic() * 8) % len(g.spin)], "a"
        return {"ok": (g.done, "g"), "failed": (g.bad, "e"),
                "skipped": ("–" if self.unicode else "-", "d")}.get(s.state, (g.todo, "d"))

    # ── screen ───────────────────────────────────────────────────────────────
    def enter_screen(self) -> None:
        """Alternate screen on /dev/tty (echo off, Ctrl-C kept), once; if impossible the lines are copied."""
        if self.fallback or self.term:
            return
        try:
            term = T.Terminal()
            term.__enter__()
        except (T.TuiUnavailable, OSError, termios.error) as e:  # no usable terminal: lines are copied instead
            log.debug("[progress] no progress screen: %s", e)
            self.fallback = True
            return
        self.term, self.unicode, self.color = term, term.unicode, term.color
        self.g, self.dirty = T.Glyphs(term.unicode), True

    def leave_screen(self) -> None:
        """Terminal restored as it was; keys typed under the screen are dropped (they would answer the next question)."""
        if self.term:
            term, self.term = self.term, None
            try:
                termios.tcflush(term.fd, termios.TCIFLUSH)
            except (OSError, termios.error) as e:  # best effort: typed keys stay in the buffer
                log.debug("[progress] keyboard buffer not flushed: %s", e)
            try:
                term.__exit__(None, None, None)
            except (OSError, termios.error) as e:  # best effort: the terminal may already be gone
                log.warning("[progress] terminal not restored: %s", e)

    def draw(self) -> None:
        """Full frame, at most eight times a second (unknown size, 0x0: 80x24); a failing draw hands over to plain copy."""
        if not self.term:
            return
        now = time.monotonic()
        if now - self.drawn < 0.12 or not (self.dirty or now - self.drawn >= 0.25):
            return
        try:
            w, h = self.term.size()
            w, h = w or 80, h or 24
            clear = "\x1b[2J" if self.term.resized else ""
            self.term.resized = False
            self.term.write(clear + "\x1b[H" + "\x1b[K\r\n".join(self.image(w, h)) + "\x1b[K\x1b[J")
        except Exception as e:  # noqa: BLE001 — any drawing bug hands over to plain copy, never blocks the install
            self.to_text()
            log.warning("[progress] drawing failed, copying lines instead: %s: %s", type(e).__name__, e)
            self.emit(b"\n".join(list(self.lines)[-30:]) + b"\n")
        self.drawn, self.dirty = now, False

    def image(self, w: int, h: int) -> List[str]:
        """Title and bar, steps (window around the current one if space is short), last lines, footer."""
        c, r = self.color, T.render_line
        done = sum(s.state in ("ok", "skipped") for s in self.steps)
        total = max(1, len(self.steps))
        counter = f" {done}/{total} · {duration(time.monotonic() - self.start)} "
        if h < 6 or w < 30:
            return [r([(" Elpis" + counter, "b")], w, c)]
        width = max(10, w - len(counter) - 3)
        filled = width * done // total
        bar = ("█" * filled + "░" * (width - filled)) if self.unicode else ("#" * filled + "-" * (width - filled))
        head = [r([(" Elpis installation", "b")], w, c), r([("  " + bar, "a"), (counter, "d")], w, c), ""]
        foot = [r([(" Log: " + self.log_path + "  ·  " if self.log_path else " ", "d"), ("Ctrl+C: interrupt", "d")], w, c)]
        room = h - len(head) - len(foot)
        rows = self.recap(w)
        span = min(len(rows), max(1, room - 4))
        if len(rows) > span:
            i = next((k for k, s in enumerate(self.steps) if s.state == "running"), done)
            top = max(0, min(i - span // 2, len(rows) - span))
            rows = rows[top:top + span]
        body = rows + [""]
        spare = room - len(body) - 1
        if spare > 0:
            name = self.current.name if self.current else ("Summary" if self.mode == "summary" else "")
            body.append(r([(f"  {name}", "d")], w, c))
            source = list(self.summary if self.mode == "summary" else self.lines) + ([self.pending] if self.pending else [])
            for line in source[-spare:]:
                body.append(r([("    " + visible(line), "d")], w, c))
        body = body[:room]
        return head + body + [""] * (room - len(body)) + foot


def main(argv: Optional[List[str]] = None) -> int:
    """Reads stdin to its end, Ctrl-C ignored (install.sh says how it stops); an end without marker: failed step."""
    ap = argparse.ArgumentParser(prog="deploy/progress.py")
    ap.add_argument("--log", default="")
    ap.add_argument("--ack-dir", default="")
    a = ap.parse_args(argv)
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    p = Progress(a.log, a.ack_dir)
    while True:
        ready = select.select([0], [], [], 0.25 if p.term else None)[0]
        if ready:
            d = os.read(0, 65536)
            if not d:
                break
            p.feed(d)
        p.draw()
    if p.pending:
        p.line(p.pending)
        p.pending = b""
    if p.mode != "copy":
        p.finish(failed=p.mode != "summary")
    return 0


if __name__ == "__main__":
    sys.exit(main())
