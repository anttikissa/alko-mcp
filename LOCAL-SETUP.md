# Local setup on this host

Running via systemd, no gcloud/Docker needed.

| Service | Port | Unit |
|---|---|---|
| Firestore emulator (firebase-tools) | 127.0.0.1:8081 | `alko-firestore.service` |
| MCP server (streamable HTTP) | 127.0.0.1:3334/mcp | `alko-mcp.service` |
| Nightly catalog sync, 04:00 Helsinki | - | `alko-sync.timer` |

Port 8081 avoids the emulator's default 8080, which Caddy already uses.
`alko-mcp` has `Requires=alko-firestore`, so starting it starts both; both are
`enabled` and come back after reboot.

```bash
systemctl status alko-mcp alko-firestore
journalctl -u alko-mcp -f
curl -s localhost:3334/health
```

## Data

The emulator is in-memory, so the unit uses `--import/--export-on-exit` with
`.run/fsdata` (gitignored) to persist ~11k products across restarts.
`KillMode=mixed` is required: the default would SIGINT the Java process too and
the export would fail.

If that dir is empty, the server auto-loads `data/seed-data.json` on the first
query (~60s, one-time). Regenerate data with:

```bash
export FIRESTORE_EMULATOR_HOST=localhost:8081 GOOGLE_CLOUD_PROJECT=alko-mcp-dev
npm run sync-data     # products from Alko's API
npm run sync-stores   # stores
npm run export-seed   # refresh data/seed-data.json
```

## Client (mcporter)

Registered globally in `~/.mcporter/mcporter.json`:

```bash
mcporter list alko --schema
mcporter call alko.search_products query=Barolo maxPrice=40 limit=3
```

## Notes

- `HOST=127.0.0.1` in the unit keeps the unauthenticated MCP port off the public
  internet. Set `API_TOKEN` before exposing it via Caddy.
- 8/9 tools work. `get_vivino_rating` returns a "blocked" error because Vivino's
  CDN serves this datacenter IP a 403; it needs a residential IP or proxy.
- Playwright chromium was installed with `npx playwright install chromium`
  (not `--with-deps`, which assumes apt).
