# Self-hosting

Run the commands in [Quick Start](README.md#quick-start) first. The system units expect the project and Bun in the service account's home directory. Adjust the paths before installation if needed.

| Service | Port | Unit |
|---|---|---|
| MCP server (streamable HTTP) | 127.0.0.1:3334/mcp | `alko-mcp.service` |
| Nightly catalog sync, 04:00 Helsinki | - | `alko-sync.timer` |

```bash
install -m 644 deploy-systemd/alko-* /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now alko-mcp.service alko-sync.timer
```

```bash
systemctl status alko-mcp alko-sync.timer
journalctl -u alko-mcp -f
curl -s localhost:3334/health
```

The nightly service runs `bun scripts/check-live.ts` after the catalog sync. To receive failure alerts in Ping, put `PING_TOKEN` and `PING_CHANNEL` in `/etc/alko-alert.conf` with permissions `0600`.

## Data

The server and timer must use the same SQLite file. Set `ALKO_DB` in both services to override the default. If the database is empty, the first query loads `data/seed-data.json` when available.

```bash
bun run sync-data     # products from Alko's API
bun run sync-stores   # stores
bun run export-seed   # refresh data/seed-data.json
```

## Client (mcporter)

```bash
mcporter list alko --schema
mcporter call alko.search_products query=Barolo maxPrice=40 limit=3
```

## Notes

- `HOST=127.0.0.1` in the unit keeps the unauthenticated MCP port off the public
  internet. Set `API_TOKEN` before exposing it via Caddy.
- 8/9 tools work. `get_vivino_rating` returns a "blocked" error because Vivino's
  CDN serves this datacenter IP a 403; it needs a residential IP or proxy.
