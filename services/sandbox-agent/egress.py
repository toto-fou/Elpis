#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""services/sandbox-agent/egress.py — way out of a container that has no network: its TCP connections and DNS queries go to the relay of the host, over a unix socket, which alone decides, resolves and connects.

Standard library only, Python >= 3.9, run by ``python3 -I -S``, with one command:

  route   in a helper container that shares the network namespace and holds NET_ADMIN: default route on an
          interface that leads nowhere, TCP and DNS redirected to the forwarder, the rest refused. These rules
          only lead somewhere: without them the container has no network at all.
  serve   in the container, under its own account: starts the forwarder and returns once it
          runs. Each name gets an address of 198.18.0.0/15, so that the host is given the name.

Relay, one line per connection: ``C host port`` or ``R name``; reply ``+`` (then the raw stream for ``C``), ``-``
name unknown or refused, else nothing. The relay ends a stream by closing its side alone, and closes both to cut it.
The forwarder first sends ``S`` and holds that connection: it ends with it, the host knows by it that the container is
served, and reads there the errors of the forwarder.
"""

import asyncio
import errno
import os
import select
import socket
import struct
import subprocess
import sys
import zlib

RELAY = "/run/elpis-net/egress.sock"
RESOLVER = "198.18.0.1"
DNS_PORT, TCP_PORT = 61053, 61080
#: Addresses given to the names: 198.18.0.0/15 without its first 256.
FIRST, COUNT = struct.unpack("!I", socket.inet_aton("198.18.1.0"))[0], 0x1FF00
CHUNK, BACKLOG = 1 << 18, 512
A, ANSWERED = 1, {1, 28, 64, 65}  # A, AAAA, SVCB, HTTPS
NOERROR, SERVFAIL, NXDOMAIN, NOTIMP = 0, 2, 3, 4

RULES = f"""*nat
-A OUTPUT -d 127.0.0.0/8 -j RETURN
-A OUTPUT -p udp --dport 53 -j DNAT --to-destination 127.0.0.1:{DNS_PORT}
-A OUTPUT -d {RESOLVER}/32 -j RETURN
-A OUTPUT -p tcp -j DNAT --to-destination 127.0.0.1:{TCP_PORT}
COMMIT
*filter
-A OUTPUT -d 127.0.0.0/8 -j ACCEPT
-A OUTPUT -d {RESOLVER}/32 -j ACCEPT
-A OUTPUT -j REJECT --reject-with icmp-port-unreachable
COMMIT
"""


def route():
    """Interface ``elpis0``, its address and the default route (the image has no ``ip``), then the rules, all or nothing."""

    def attribute(kind, value):
        return struct.pack("=HH", 4 + len(value), kind) + value + bytes(-len(value) % 4)

    def change(kind, message):
        s.send(struct.pack("=IHHII", 16 + len(message), kind, 0x405, 0, 0) + message)
        code = -struct.unpack_from("=i", s.recv(4096), 16)[0]
        if code not in (0, errno.EEXIST):  # container already set up: the host was restarted
            raise OSError(code, os.strerror(code))

    device, address = "elpis0", socket.inet_aton(RESOLVER)
    dummy = attribute(18, attribute(1, b"dummy"))  # IFLA_LINKINFO, IFLA_INFO_KIND
    no_ipv6 = attribute(26, attribute(10, attribute(8, b"\1")))  # names would be asked for twice
    with socket.socket(socket.AF_NETLINK, socket.SOCK_RAW) as s:
        try:
            for up, options in (0, dummy), (0, no_ipv6), (1, b""):  # RTM_NEWLINK
                change(16, struct.pack("=BxHiII", 0, 0, 0, up, up) + attribute(3, b"elpis0\0") + options)
        except OSError as e:  # a browser that sees the loopback alone believes it is offline
            print(f"no interface but the loopback ({e}): web pages will be told they are offline", file=sys.stderr)
            device = "lo"
        index = struct.pack("=I", socket.if_nametoindex(device))
        change(20, b"\2\x20\0\0" + index + attribute(1, address) + attribute(2, address))  # RTM_NEWADDR, /32
        change(24, struct.pack("=8BI", 2, 0, 0, 0, 254, 3, 253, 1, 0) + attribute(4, index))  # RTM_NEWROUTE
    subprocess.run(["/usr/sbin/iptables-restore"], input=RULES.encode(), check=True, timeout=20)


#: Name behind each address given; what is under way: asyncio alone forgets a task that waits once its program has stopped sending.
names, tasks = {}, set()


def address_of(name):
    """Address of a name, always the same one unless two names compete for it; the oldest leaves when all are taken."""
    if len(names) == COUNT:
        del names[next(iter(names))]
    n = zlib.crc32(name.encode()) % COUNT
    while names.setdefault(FIRST + n, name) != name:
        n = (n + 1) % COUNT
    return struct.pack("!I", FIRST + n)


def start(work):
    task = asyncio.ensure_future(work)
    tasks.add(task)
    task.add_done_callback(tasks.discard)


async def ask(line):
    """Stream to the relay after its one-byte reply; the caller closes it."""
    reader, writer = await asyncio.open_unix_connection(RELAY, limit=CHUNK)
    writer.write(line.encode())
    return await reader.read(1), reader, writer


async def answer(udp, query, client):
    """Reply to a query of one question, none when it is cut short; an address for ``A`` only: the other types learn that the name exists."""
    labels, end = [], 12
    try:
        while size := query[end]:
            labels.append(query[end + 1 : end + 1 + size])
            end += 1 + size
        kind = query[end + 1] << 8 | query[end + 2]
    except IndexError:
        return
    name, code, ip = b".".join(labels).decode("latin1").lower(), NOERROR, None
    if kind not in ANSWERED:
        code = NOTIMP
    elif name == socket.gethostname().lower():
        ip = socket.inet_aton("127.0.0.1")
    else:
        try:
            reply, _, writer = await ask(f"R {name}\n")
            writer.close()
        except OSError:
            reply = b""
        code = {b"+": NOERROR, b"-": NXDOMAIN}.get(reply, SERVFAIL)
        ip = address_of(name) if code == NOERROR else None
    found = ip is not None and kind == A
    reply = query[:2] + struct.pack("!5H", 0x8180 | code, 1, found, 0, 0) + query[12 : end + 5]
    if found:
        reply += b"\xc0\x0c" + struct.pack("!HHIH", A, 1, 10, 4) + ip
    udp.sendto(reply, client)


async def pump(reader, writer, ended=lambda: None):
    while data := await reader.read(CHUNK):
        writer.write(data)
        await writer.drain()
    ended()
    writer.write_eof()


async def forward(reader, writer):
    """One connection of the container: joined through the relay, and reset unless its reply comes to its end."""
    sock, ends = writer.get_extra_info("socket"), [writer]

    def reset_on_close(yes):
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", yes, 0))

    def replied():
        poll = select.poll()
        poll.register(relay.get_extra_info("socket"), 0)
        if poll.poll(0) and not reader.at_eof():  # both sides closed, while the program could still send
            raise ConnectionResetError
        reset_on_close(False)

    try:
        reset_on_close(True)
        port, ip = struct.unpack("!2xHI8x", sock.getsockopt(socket.SOL_IP, 80, 16))  # SO_ORIGINAL_DST
        host = names.get(ip) or socket.inet_ntoa(struct.pack("!I", ip))
        reply, stream, relay = await ask(f"C {host} {port}\n")
        ends.append(relay)
        if reply == b"+":
            await asyncio.gather(pump(reader, relay), pump(stream, writer, replied))
    except OSError:
        pass  # one end left, or no relay
    for end in ends:
        end.close()


async def forwarder(udp, tcp, held):
    """Serves for as long as the relay holds this connection, where it tells its errors."""
    reader, writer = await asyncio.open_unix_connection(sock=held)
    loop = asyncio.get_running_loop()
    loop.set_exception_handler(lambda _, what: writer.write(repr(what.get("exception") or what["message"]).encode()))
    loop.add_reader(udp, lambda: start(answer(udp, *udp.recvfrom(4096))))
    await asyncio.start_server(lambda *ends: start(forward(*ends)), sock=tcp, limit=CHUNK, backlog=BACKLOG)
    await reader.read()


def serve():
    """The forwarder, away from ``docker exec`` once it listens and the relay holds its first connection."""
    udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM | socket.SOCK_NONBLOCK)
    try:
        udp.bind(("127.0.0.1", DNS_PORT))
        tcp = socket.create_server(("127.0.0.1", TCP_PORT), backlog=BACKLOG)
    except OSError as e:  # the forwarder of another host asks whatever relay listens
        return print(f"ports not taken ({e}), already served?", file=sys.stderr)
    held = socket.socket(socket.AF_UNIX)
    held.connect(RELAY)
    held.sendall(b"S\n")
    if held.recv(1) != b"+":
        sys.exit("refused by the relay of the host")
    if os.fork() == 0:
        os.setsid()
        null = os.open(os.devnull, os.O_RDWR)
        for fd in (0, 1, 2):
            os.dup2(null, fd)
        asyncio.run(forwarder(udp, tcp, held))


if __name__ == "__main__":
    {"route": route, "serve": serve}[sys.argv[1]]()
