#!/bin/sh
# SPDX-License-Identifier: MIT
# services/sandbox-agent/start.sh — start of an account's container, under a clean environment (`container.ts`): folders given to their accounts, then the command without root.
set -euf

# Working folder of the browser service: to its own account, closed to the agent's.
if [ -d /var/lib/elpis-browser ]; then
    chown 10002:10002 /var/lib/elpis-browser
    chmod 0700 /var/lib/elpis-browser
fi

# Account folders created under its UID: root follows no link in /work; the command writes to /dev/null, not to the container log.
exec setpriv --reuid=10001 --regid=10001 --clear-groups -- \
    /bin/sh -c 'mkdir -p /work/.python-user /work/.local/bin /work/.npm-global 2>/dev/null; exec "$@" >/dev/null 2>&1' start "$@"
