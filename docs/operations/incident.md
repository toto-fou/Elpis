# Recovering from an incident

- **Database server unreachable**: `sudo ./elpis db use sqlite` then
  `sudo systemctl restart elpis.target` (without services: the same command without
  `sudo`, then `./elpis restart`). The application restarts on the local
  SQLite file — the one from before the switch to the server, or a backup
  snapshot put in its place: what has been written to the server since is not
  in it. To go back to the server, `sudo ./elpis db transfer --to <target>` copies
  to an **empty** database (empty or recreate the server's database), then
  `sudo ./elpis db use <target>` selects it.
- **Restart during a generation**: on shutdown, the core lets the replies in
  progress finish while it still serves everything else, 2 minutes at most, then
  stops those left and saves what they wrote (**Continue** resumes them). A
  window with the time left warns every user connected. No new reply starts
  meanwhile: a message sent then waits in the page and leaves after the restart.
  The whole stop takes 300 s at most (systemd units:
  `TimeoutStopSec=310`; `./elpis stop` waits as long, and stops the tools only
  afterwards). To stop at once, signal the core again:
  `sudo systemctl kill -s TERM elpis-main`.
- **Restart requested** ("Restart" in the console, end of a database or HTTPS
  switch): the core shuts down cleanly with exit code 75. systemd restarts it
  (`Restart=always`); under `./elpis start`, `deploy/node/relance.sh` restarts
  main or admin, and only on that code (a stop by `./elpis stop` or a crash does
  not restart it).
- **Interrupted sandbox snapshot restore**: the interface reports it; run the
  restore again.
- **Failed upgrade**: `./elpis upgrade` stops at the failing step and says so;
  fix the problem, then `./elpis upgrade --no-backup` (the first run's backup is
  in `backups/`), or roll back.
- In all cases: `./elpis doctor`.
