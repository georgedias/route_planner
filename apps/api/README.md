# ERP API workspace

**Maintenance candidate: 1.0.1 — Security hardening.** Production remains v1.0.0 until the candidate passes verification and deployment acceptance.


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

The API handles OAuth token exchange and read-only route listing/detail retrieval; the browser receives an encrypted HttpOnly session cookie. No route writes or synchronization are supported. This integration does not provide ERP account authentication or hosted route persistence. One registered OAuth client serves all users; individual users authorize their own Ride with GPS accounts, not their own developer credentials. The public Render deployment and database-disabled health response were confirmed on December 7, 2026, before the multi-user update. The subsequent five multi-user production acceptance checks passed by user report on December 7, 2026.

### Account identity and workspace checks

`GET /api/v1/integrations/ridewithgps/identity` returns `{account: null}` when disconnected or `{account: {id, name}}` for the authenticated account, using the provider current-user endpoint. The new frontend sends `x-erp-account` on route and disconnect requests; the API checks it against the authenticated identity. Legacy clients omitting the header retain existing behavior. Identity lookup adds an upstream request and can fail independently of the local session status. No ERP account database is created.

### Route library and security hardening

`GET /api/v1/integrations/ridewithgps/routes` accepts `page`, `search`, `source` (`all`, `account`, `pinned`) and `visibility` (`all` or a provider visibility value). The service combines `/api/v1/routes.json` and `/api/v1/collections/pinned.json`, excludes activities, deduplicates by route ID, filters and sorts before returning pages of 10, 25, 50 or 100 (legacy default 100 when pageSize is omitted). Metadata includes pagination, warnings and visibility options. Account retrieval is bounded to 1,000 records; warnings indicate incomplete retrieval. `GET /api/v1/integrations/ridewithgps/routes/:id` retrieves an authorized route for import, including direct URL/ID imports. No general collection browsing is implemented.

OAuth state expires after ten minutes; encrypted sessions have a server-enforced 30-day maximum. Upstream requests are bounded by timeouts. Disconnect requires a trusted Origin and `x-erp-request: 1`; the response distinguishes local disconnection from confirmed revocation. Production cookies use Secure, HttpOnly and SameSite=Lax. Prefer same-origin deployment or compatible same-site HTTPS domains; cross-site cookie behavior remains a deployment acceptance requirement. Both secrets must be independent base64-encoded 32-byte values. OAuth configuration is required when using the integration, not for basic API startup.

## API rate limiting (optional configuration)

Rate limiting is enabled automatically in local, Render and VPS API processes. No additional Render environment variables are required. Set an override only when needed; values must be positive safe integers (requests per minute). Missing or invalid values use the defaults.

| Environment variable | Default | Endpoint category |
|---|---:|---|
| `ERP_RATE_CONNECT_PER_MINUTE` | 10 | OAuth connect |
| `ERP_RATE_CALLBACK_PER_MINUTE` | 20 | OAuth callback |
| `ERP_RATE_STATUS_PER_MINUTE` | 60 | Connection status |
| `ERP_RATE_IDENTITY_PER_MINUTE` | 60 | Account identity |
| `ERP_RATE_ROUTES_PER_MINUTE` | 20 | Route library |
| `ERP_RATE_ROUTE_PER_MINUTE` | 30 | Individual route |
| `ERP_RATE_DISCONNECT_PER_MINUTE` | 10 | Disconnect |
| `ERP_RATE_REST_PER_MINUTE` | 15 | Rest stop endpoints |

The limiter uses fixed one-minute windows per client IP and category, with a per-process global category ceiling of 20 times the configured limit and a maximum of 10,000 client/category buckets per window. Exceeding a limit returns HTTP 429 with `Retry-After` (seconds until the next window). Health endpoints and OPTIONS requests are exempt. Counters reset on process restart; this is not distributed rate limiting. The separate Overpass six-upstream-attempts-per-minute limit still applies.

`ERP_TRUST_PROXY_HOPS` is optional: unset or 0 leaves Express proxy trust disabled; integers 1–5 enable that number of trusted hops. Behind Render or a VPS reverse proxy, users may share a socket-peer bucket by default. Do not enable proxy trust until the actual proxy topology and forwarded-header handling have been verified; incorrect trust can permit spoofing. No proxy hop count is prescribed for Render.

For example, to increase only the route-library limit, set `ERP_RATE_ROUTES_PER_MINUTE=40` in Render Environment and save/deploy. Keep the defaults initially. No Redis or database is needed.

## Rest Stop Discovery

`POST /api/v1/rest-stops/search` searches OpenStreetMap data through Overpass. It accepts route coordinates, a supported radius (500 m, 1 km, 2 km or 5 km), and selected categories: convenience stores/supermarkets, fuel stations, cafés/restaurants, public toilets and drinking-water points. The API returns mapped places and tags; the frontend calculates approximate position along the route and distance from it. Checkpoint creation and replacement are frontend responsibilities.

Configure `OVERPASS_API_URLS` as a comma-separated endpoint list and `OVERPASS_USER_AGENT` to identify the application. Consult `.env.example` for current endpoint examples. The legacy `OVERPASS_API_URL` remains supported when the list is unset; it is tried first with built-in public fallbacks available. Endpoint availability can change.

Transient HTTP failures (408, 429, 500, 502, 503 and 504), timeouts, connection errors and unreadable upstream responses trigger bounded retries with exponential backoff and jitter. Each actual upstream attempt counts toward the limit of six requests per minute per API process, including failover. Successful results, including empty sets, are cached in memory for five minutes. Restarting the API clears the cache and counter.

Route coordinates are sent to the configured Overpass service. OpenStreetMap data may be incomplete or stale; mapped opening-hours text is not a live open/closed status. Distance from the route is a straight-line estimate, not a road detour. Keep OpenStreetMap attribution visible. Hosted Overpass acceptance testing remains pending.

## Enhanced POI Discovery — approved provider registry

`POST /api/v1/pois/search` uses an optional ordered, API-side registry, configured with `ERP_POI_OVERPASS_PROVIDERS` (JSON array, maximum eight providers). Each entry has a unique safe diagnostic `id`, an approved HTTPS `endpoint` without credentials/query/fragment, and `coverage`: one of `"global"`, a qualified rectangle `[west, south, east, north]` in decimal degrees, or `{"rectangles":[[west,south,east,north],...]}` (1–32 explicitly qualified rectangles for a single endpoint).

Example (illustrative endpoints and coverage; replace with operator-approved values):

```json
[
  {"id":"central","endpoint":"https://central.example.invalid/api/interpreter","coverage":[-103,36,-94,41]},
  {"id":"world","endpoint":"https://global.example.invalid/api/interpreter","coverage":"global"}
]
```

For Windows Command Prompt, set the JSON on one line; do not escape the embedded double quotes with backslashes:

```cmd
set "ERP_POI_OVERPASS_PROVIDERS=[{"id":"central","endpoint":"https://central.example.invalid/api/interpreter","coverage":[-103,36,-94,41]},{"id":"world","endpoint":"https://global.example.invalid/api/interpreter","coverage":"global"}]"
```

Order determines preference among coverage-qualified endpoints. ERP checks each planned section independently against the original geometry, physical search radius and conservative simplification margin. It does not use the browser's location or map tile provider to select an endpoint. Each checkpoint search area or route section must be fully covered by its selected provider. The first eligible endpoint is preferred, subject to the existing health-related cooldown and bounded failover. Uncovered sections are reported as gaps; verified results from other sections are retained. Multiple regions can be configured once; no per-route rectangle edits are needed. A rectangle is an operator assertion of complete provider coverage, not a guarantee of POI completeness or an automatically inferred coverage area.

An explicit nonempty registry setting replaces the legacy Enhanced POI configuration (an explicit JSON empty array disables Enhanced POI providers). If the registry is unset or blank, the existing `ERP_POI_OVERPASS_URL` / `ERP_POI_OVERPASS_COVERAGE=global` and optional `ERP_POI_OVERPASS_FALLBACK_URL` / `ERP_POI_OVERPASS_FALLBACK_COVERAGE=global|bbox` / `ERP_POI_OVERPASS_FALLBACK_BBOX` remain supported. Invalid registry configuration fails closed; it does not silently enable the legacy endpoints. Restart the API after changing its environment.

`ERP_POI_OVERPASS_MAX_DATA_AGE_HOURS` and `ERP_POI_DIAGNOSTICS=true` continue to apply. Diagnostics identify the selected provider by registry ID, not by endpoint URL or route coordinates. All providers share the existing attempt ceiling, rate limit, deadline and freshness controls. Provider selection and failover occur per section. The existing geometry partitioning and four-attempt limit are unchanged: a section crossing a coverage boundary still needs a provider that covers the entire buffered section; ERP does not dynamically split sections at provider boundaries. A shorter interval may help. Complete results alone are cached; deadline expiry retains verified partial results, whereas explicit cancellation discards results. Traditional Rest Stops configuration and behavior are unchanged.

### Worldwide deployment readiness and provider qualification

Multiple rectangles are useful where an approved service covers several distinct areas. Example (synthetic coverage; not a real provider assertion):

```json
{"id":"regional","endpoint":"https://regional.example.invalid/api/interpreter","coverage":{"rectangles":[[-103,36,-94,41],[-89,33,-84,37]]}}
```

ERP checks that every conservatively buffered point or arc is contained in at least one rectangle of the same provider, for both original and transmitted geometry. It never replaces several areas with their combined bounding rectangle. Gaps and uncertain boundary cases require a qualified alternate. Overlapping areas can contribute to a section only if every individual buffered envelope is contained; the method deliberately may reject some union-covered boundary cases. The existing global, single-rectangle and legacy variables remain compatible. Named continent labels are not geographic proof; polygon coverage and dynamic geographic-boundary splitting are not implemented.

**Production provider candidates (documentation reviewed 2026-12-21, not live-qualified):**

| Candidate | Published scope / endpoint |
|---|---|
| Private.coffee | Global dataset: `https://overpass.private.coffee/api/interpreter` |
| Dresel Europe | Geofabrik Europe: `https://ovp.dresel.systems/api/interpreter` |
| Dresel North America | Geofabrik North America: `https://ovp.dresel.systems/api-na/interpreter` |
| Dresel Central America | Geofabrik Central America: `https://ovp.dresel.systems/api-ca/interpreter` |
| Dresel South America | Geofabrik South America: `https://ovp.dresel.systems/api-sa/interpreter` |
| Dresel Asia | Geofabrik Asia: `https://ovp.dresel.systems/api-as/interpreter` |
| Dresel Africa | Geofabrik Africa: `https://ovp.dresel.systems/api-af/interpreter` |
| Dresel Oceania | Geofabrik Oceania: `https://ovp.dresel.systems/api-oc/interpreter` |

References: [Private.coffee terms and privacy](https://overpass.private.coffee/), [Dresel FAQ (coverage and usage)](https://ovp.dresel.systems/en/faq.html), [Dresel privacy notice](https://ovp.dresel.systems/en/impressum.html), [OSM public instance directory](https://wiki.openstreetmap.org/wiki/Overpass_API).

Dresel's extracts are not textbook continent boundaries; its service may return HTTP success with zero results outside an extract. Do not mark these regional endpoints global or infer a rectangle from a city smoke test. Validate coverage against the provider's actual published extract and qualify conservative rectangles before registration. Neither public service guarantees availability. Respect attribution, fair use, a meaningful contact-bearing User-Agent, and provider guidance on contacting operators before significant load. The main FOSSGIS Overpass endpoint has restrictions on app usage and is not proposed as a production fallback. Do not enable a new provider merely because it appears in this list. A second independent global provider or contracted service is still an operational qualification item; seven endpoints on one operator are not seven independent availability domains.

Provider privacy policies also matter: the route geometry and search terms are sent upstream; Dresel reports keeping query text (including coordinates) and associated logs for 14 days. Private.coffee asks integrators to reference its privacy policy and avoid sending personal information. Review the disclosure and provider terms for the planned use before enabling it in production. Do not use public providers for confidential routes or as the sole source for emergency planning. Review the Traditional Rest Stops provider configuration separately, since this registry is only for Enhanced POI Discovery.

**Opt-in local smoke probes** — start the development API with the approved registry and `ERP_POI_DIAGNOSTICS=true`. The script sends a single 0.50-mile public city-centre sample via ERP's loopback endpoint, not directly to Overpass. It requires a fresh, complete, positive, uncached response to report PASS. It prints no facility details and performs no automatic retries beyond ERP's existing service policy. An empty, partial, stale, cached or unavailable result is INCONCLUSIVE, not proof of coverage or absence. Look at the API diagnostic log to confirm which provider actually served the sample.

```cmd
node scripts/probe-poi-worldwide.cjs --list
node scripts/probe-poi-worldwide.cjs kansas
```

Run one sample at a time, waiting at least 60 seconds between invocations and respecting any longer provider cooldown. Other sample names: `coldwater`, `london`, `lisbon`, `paris`, `tokyo`, `sydney`, `sao-paulo`, `nairobi`, `guatemala-city`. An optional final argument selects a different local API port. The probe uses `ERP_POI_OVERPASS_MAX_DATA_AGE_HOURS` if set in its own command prompt, otherwise 168 hours. Run from a separate command prompt while the API is running. A probe PASS qualifies that particular test response only; international route, provider boundary, freshness, failover and hosted network verification remain necessary.

**Render deployment**: add the approved one-line JSON registry as `ERP_POI_OVERPASS_PROVIDERS` in the API Web Service's Environment settings (plain JSON value, not a shell command); use `ERP_POI_OVERPASS_MAX_DATA_AGE_HOURS=168` initially and `ERP_POI_DIAGNOSTICS=false` for normal production. Use Save only until the planned controlled v1.3.0 deploy. Verify provider terms, actual extract coverage, privacy notice, permitted load and live probe evidence before release. The shared upstream budget is per API process, not a distributed limit; any future multi-instance scaling requires a coordinated capacity and rate-limit review. [Render environment configuration](https://render.com/docs/configure-environment-variables).

## Security and readiness

Render serves the built frontend and API on one HTTPS origin when `ERP_RENDER_HOSTED=true`. `ERP_ACCESS_MODE=public` permits anonymous planner access; private mode (the runtime default) requires `ERP_ACCESS_USER` and `ERP_ACCESS_PASSWORD` (at least 24 characters). Ride with GPS routes still require individual OAuth authorization. `/healthz` is the generic hosted readiness probe; `/api/v1/health` reports database status. The database-free response is HTTP 200 with `database: not_configured` and `postgis: null`. The hosted referrer policy is `strict-origin-when-cross-origin` for OpenStreetMap tiles.

This is not a general-purpose multi-tenant route-storage API. Browser workspaces are not server-enforced access control. Keep secrets secure and review proxy trust, database TLS, backups, migrations and operational controls as applicable. See [Render deployment](../../README.md#public-render-deployment) and [frontend workspace guidance](../web/README.md#guest-and-connected-workspaces).

## Optional managed PostgreSQL on Render

The Blueprint does not provision a database. For optional database infrastructure, create a managed PostgreSQL instance in the same region and enable PostGIS with administrative credentials (`CREATE EXTENSION IF NOT EXISTS postgis;`). Create a separate restricted login role with a strong password, no superuser, createdb or createrole privileges, and grant CONNECT on the database, USAGE on public and SELECT on public.spatial_ref_sys for the health check. Review public database and schema privileges before restricting them, especially on a shared database. Use the restricted role's internal connection URL as `DATABASE_URL`; use `DATABASE_SSL=false` only on an appropriately protected private network. The existing TLS option disables certificate verification, so do not use it as a secure external database connection without correcting that configuration. Restrict external database access. Redeploy and check `/api/v1/health` for `database: connected` and `postgis: true`. Remove `DATABASE_URL` and redeploy to disable database use. This infrastructure does not synchronize browser routes.

## v1.1.0 API additions

`GET /api/v1/version` returns HTTP 200 with `Cache-Control: no-store`. Fields: `name`, `version`, `buildDate` (UTC ISO timestamp or null), `commit` (Git revision or null), and `environment` (`hosted`, `production`, or `local`). The deployed v1.1.0 response identifies environment `hosted`, revision `998bd3c331150b655b8e2ecf099c52a9f0580c19` and build date `2026-12-10T20:03:05.027Z`. No secrets are included.

Route library requests may specify `pageSize=10|25|50|100` and `refresh=0|1`; invalid options return 400. Omitting pageSize retains legacy 100-route pages. The UI explicitly requests 25 by default. Example: `GET /api/v1/integrations/ridewithgps/routes?page=1&pageSize=25&source=all&visibility=all`. Authentication remains required; unauthenticated requests return 401. Eligible explicit-page-size requests use in-memory snapshots scoped to session, verified account and source, with 60-second TTL, up to 20 snapshots and 512 KiB serialized data per snapshot. Identity is validated before reuse. Refresh bypasses completed snapshots; identical in-flight retrievals may coalesce. Disconnect and authorization failures invalidate relevant snapshots; incomplete retrievals retain warnings and are not cached as complete. This is not durable route storage or a distributed cache.

[Stable release v1.1.0](https://github.com/georgedias/route_planner/releases/tag/v1.1.0)
