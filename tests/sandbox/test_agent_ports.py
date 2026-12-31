# SPDX-License-Identifier: MIT
"""tests/sandbox/test_agent_ports.py — servers of the sandbox seen by the agent: raw tunnel to localhost only, list of the listening ports."""
from __future__ import annotations

import os
import socket
import threading

import httpx
import pytest

from tests.agent_bac import S


@pytest.fixture
def agent(tmp_path):
    path = str(tmp_path / "a.sock")
    srv = S.serve(str(tmp_path), path)
    threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
    yield path
    srv.shutdown()
    srv.server_close()


@pytest.fixture(params=[(socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")])
def echo(request):
    family, host = request.param
    with socket.socket(family, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        s.listen()

        def run() -> None:
            try:
                c, _ = s.accept()
            except OSError:
                return
            with c:
                while data := c.recv(4096):
                    c.sendall(data.upper())

        threading.Thread(target=run, daemon=True).start()
        yield s.getsockname()[1]


def _connect(path: str, target: str) -> tuple[bytes, socket.socket]:
    c = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    c.settimeout(10)
    c.connect(path)
    c.sendall(f"CONNECT {target} HTTP/1.1\r\nHost: x\r\n\r\n".encode())
    head = b""
    while b"\r\n\r\n" not in head:
        head += c.recv(1)
    return head.split(b" ", 2)[1], c


def test_tunnel_reaches_localhost_v4_and_v6(agent, echo):
    status, c = _connect(agent, f"localhost:{echo}")
    with c:
        assert status == b"200"
        c.sendall(b"abc")
        assert c.recv(10) == b"ABC"
        c.shutdown(socket.SHUT_WR)
        assert c.recv(10) == b""


@pytest.mark.parametrize("target", ["example.org:80", "10.0.0.1:80", "localhost:0", "localhost:70000", "localhost:x"])
def test_tunnel_never_leaves_localhost(agent, target):
    status, c = _connect(agent, target)
    c.close()
    assert status.startswith(b"4")


def _listed(path: str) -> dict:
    with httpx.Client(transport=httpx.HTTPTransport(uds=path), base_url="http://agent", timeout=30) as c:
        return {p["port"]: p["name"] for p in c.get("/v1/ports").json()["ports"]}


def test_listening_ports(agent, echo):
    found = _listed(agent)
    assert "python" in found[echo] or "pytest" in found[echo]


def test_listening_ports_leave_out_the_network_forwarder(agent, echo, monkeypatch):
    monkeypatch.setattr(S, "_FORWARDER_UID", str(os.getuid()))
    assert echo not in _listed(agent)
