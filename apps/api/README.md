# ERP API workspace

NestJS REST API for Endurance Route Planner. The API supports health checks, import-only Ride with GPS OAuth and OpenStreetMap rest stop discovery. PostgreSQL/PostGIS is optional. See the [repository README](../../README.md) for the frontend and local production workflow.

## Development

Run commands from the repository root. Copy `apps/api/.env.example` to `apps/api/.env` if it does not already exist; preserve existing credentials. The example contains a local database URL, so remove it or leave it empty to run without a database.

```sh
npm run dev:api
```

Check `http://localhost:3000/api/v1/health`. Configure `PORT` and `WEB_ORIGIN` (normally `http://localhost:5173` for development). A configured database must be reachable; an omitted database URL disables TypeORM registration.

### Optional PostgreSQL/PostGIS

```sh
docker compose up -d postgres
docker compose exec -T postgres psql -U planner -d endurance_route_planner < apps/api/database/migrations/001_initial_schema.sql
```

Configure `DATABASE_URL` and `DATABASE_SSL` as appropriate. PostGIS is enabled on a fresh Docker volume. TypeORM schema synchronization is disabled; apply migrations explicitly. The current SSL option enables TLS with certificate verification disabled; review this before public deployment. The initial schema is infrastructure, not a completed hosted route repository.

## Build and local production

```sh
npm run build:api
npm run typecheck --workspace @endurance-route-planner/api
```

On Windows, use `scripts\build-local-production.cmd` followed by `scripts\start-local-production-api.cmd` from the repository root. The latter sets `NODE_ENV=production`, port 3000, `WEB_ORIGIN=http://localhost:4173` and the local preview OAuth return URL. Start the frontend separately. For a container build, run `docker build -f apps/api/Dockerfile .` from the repository root.

## Ride with GPS integration configuration

The integration is import-only. Configure the following on the secure API host:

| Variable | Purpose |
|---|---|
| `RWGPS_API_KEY` | API client identification |
| `RWGPS_CLIENT_ID` | OAuth client ID |
| `RWGPS_CLIENT_SECRET` | OAuth client secret |
| `RWGPS_REDIRECT_URI` | Registered callback URI, e.g. `https://api.example.com/api/v1/integrations/ridewithgps/callback` |
| `RWGPS_RETURN_URL` | Frontend return URL |
| `RWGPS_SESSION_ENCRYPTION_KEY` | Session encryption secret |
| `RWGPS_STATE_SECRET` | OAuth state secret |

Generate the last two independently using `openssl rand -base64 32`. Keep all secrets out of frontend environment variables and source control. Register the exact callback URI with Ride with GPS. Set `WEB_ORIGIN` to the exact frontend origin(s), comma-separated if needed. Serve deployed services over HTTPS, preferably on same-site frontend and API domains.

The API handles OAuth token exchange and read-only route listing/detail retrieval; the browser receives an encrypted HttpOnly session cookie. No route writes or synchronization are supported. This integration does not provide ERP account authentication or hosted route persistence. Local development and production hosted OAuth workflows passed user testing. Public deployment and automated security validation remain pending.

### Route library and security hardening

`GET /api/v1/integrations/ridewithgps/routes` accepts `page`, `search`, `source` (`all`, `account`, `pinned`) and `visibility` (`all` or a provider visibility value). The service combines `/api/v1/routes.json` and `/api/v1/collections/pinned.json`, excludes activities, deduplicates by route ID, filters and sorts before returning pages of 100. Metadata includes pagination, warnings and visibility options. Account retrieval is bounded to 1,000 records; warnings indicate incomplete retrieval. `GET /api/v1/integrations/ridewithgps/routes/:id` retrieves an authorized route for import, including direct URL/ID imports. No general collection browsing is implemented.

OAuth state expires after ten minutes; encrypted sessions have a server-enforced 30-day maximum. Upstream requests are bounded by timeouts. Disconnect requires a trusted Origin and `x-erp-request: 1`; the response distinguishes local disconnection from confirmed revocation. Production cookies use Secure, HttpOnly and SameSite=Lax. Prefer same-origin deployment or compatible same-site HTTPS domains; cross-site cookie behavior remains a deployment acceptance requirement. Both secrets must be independent base64-encoded 32-byte values. OAuth configuration is required when using the integration, not for basic API startup.

## Rest Stop Discovery

`POST /api/v1/rest-stops/search` searches OpenStreetMap data through Overpass. It accepts route coordinates, a supported radius (500 m, 1 km, 2 km or 5 km), and selected categories: convenience stores/supermarkets, fuel stations, cafés/restaurants, public toilets and drinking-water points. The API returns mapped places and tags; the frontend calculates approximate position along the route and distance from it. Checkpoint creation and replacement are frontend responsibilities.

Configure `OVERPASS_API_URLS` as a comma-separated endpoint list and `OVERPASS_USER_AGENT` to identify the application. Consult `.env.example` for current endpoint examples. The legacy `OVERPASS_API_URL` remains supported when the list is unset; it is tried first with built-in public fallbacks available. Endpoint availability can change.

Transient HTTP failures (408, 429, 500, 502, 503 and 504), timeouts, connection errors and unreadable upstream responses trigger bounded retries with exponential backoff and jitter. Each actual upstream attempt counts toward the limit of six requests per minute per API process, including failover. Successful results, including empty sets, are cached in memory for five minutes. Restarting the API clears the cache and counter.

Route coordinates are sent to the configured Overpass service. OpenStreetMap data may be incomplete or stale; mapped opening-hours text is not a live open/closed status. Distance from the route is a straight-line estimate, not a road detour. Keep OpenStreetMap attribution visible. Hosted Overpass acceptance testing remains pending.

## Security and readiness

Do not expose this scaffold as a production multi-tenant API. ERP account authentication, account-owned route endpoints, authorization guards and production security are not complete. Configure secrets securely, review database TLS verification, migrations, backups, rate limits and deployment controls before public use. Local production startup was user-tested; public deployment has not yet been validated.
