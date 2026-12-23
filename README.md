# Endurance Route Planner (ERP)

**v1.3.0 — Auto Compute and Enhanced POI Discovery.** See [GitHub Releases](https://github.com/georgedias/route_planner/releases) for published versions, release notes and release history.

A Vue 3 and TypeScript application for planning endurance cycling routes, checkpoint schedules, riding speeds and stops. The npm-workspaces monorepo includes a NestJS API for integrations and optional PostgreSQL/PostGIS infrastructure. Route planning calculations remain in the frontend.

Auto Compute executes its computationally intensive schedule optimization in a dedicated Web Worker, separate from the browser's main user-interface thread. It evaluates candidate pacing and stop-duration plans against the captured route, time limit, desired finish buffer and configured rider constraints, including nighttime pacing, terrain adjustments and checkpoint time constraints. This allows the interface to remain responsive and the rider to cancel a calculation. Search limits and a watchdog bound the amount of work; a result may be a verified feasible plan without a proof that it is the global optimum. Computation does not alter the active route until the rider explicitly applies a verified, current result. No remote optimization service or server-side route storage is required.

## Current capabilities

- GPX 1.1 and Garmin TCX route import, preserving original waypoint names and coordinates.
- MapLibre GL maps with OpenStreetMap attribution, elevation profile and automatic route fitting.
- Miles or kilometres, editable target distance independent of imported geometry, and distance mismatch warnings.
- Overall or per-segment riding speeds, ride start date/time, time limits, arrival/departure schedules and stop durations.
- Split, Rest Stop and Aid Station checkpoints, with a protected Finish checkpoint.
- Browser persistence using IndexedDB with localStorage fallback.
- GPX export with versioned planner metadata for round-trip restoration of checkpoint types, names, distances, speeds, durations and ride settings.
- Import-only Ride with GPS OAuth integration and OpenStreetMap rest stop discovery through the API.
- Localized road-following cycling modifications with discovered or custom destinations, preview, durable Apply and single-level Undo.
- Collapsible elevation profile with gain, loss, minimum and maximum statistics.
- Auto Compute: compare and optimize moving speeds and rest durations with finish-time, nighttime, terrain and checkpoint constraints; review before Apply and restore the previous plan with session-scoped Undo.
- Enhanced POI Discovery: six categories, 36 facility types, seven presets, configurable geographic scopes, unit-aware radii and bounded, coverage-qualified provider selection.
- Add a new checkpoint directly on the route or via a validated cycling out-and-back to a discovered facility, without requiring an existing checkpoint.
- Collapsible checkpoint list, contextual help, consistent action buttons and display precision of at most two decimal places for distance, speed and numeric durations.
- Categorized, searchable in-application Help with keyword synonyms and highlighted matches.
- Optional privacy-oriented web traffic and performance analytics for configured production deployments.

For detailed workflows, search **? Help** in the application.

## Repository structure

```text
apps/web/          Vue 3, Vite, Pinia and MapLibre frontend
apps/api/          NestJS REST API
packages/shared/   Shared route domain types
scripts/           Windows local production and automated test scripts
docker-compose.yml Optional PostgreSQL/PostGIS database
package.json       Workspace commands
```

See [Frontend documentation](apps/web/README.md) and [API documentation](apps/api/README.md).

## Requirements and installation

- Node.js 22.22.2+ (22.x), 24.15.0+ (24.x), or 26.0.0+ for development and automated testing. Use a supported Node.js release.
- npm 10+.
- Docker Desktop or Docker Engine only for the optional local database.

From the repository root:

```sh
npm install
```

## Local mode

```sh
npm run dev
```

Open `http://localhost:5173`. Local planning does not require accounts, an API, Docker or PostgreSQL. API-backed integrations require a running API even when the planner is in local mode. The active route is automatically saved in the current browser profile and origin. Private browsing, clearing site data or changing origins may prevent restoration; export GPX for portable backups.

## Hosted development mode

Hosted development runs the frontend and API separately. The Render deployment serves both on one origin. Multi-user OAuth and browser workspaces do not constitute a hosted route-storage service.

1. Copy `apps/api/.env.example` to `apps/api/.env` if no configuration exists. Do not overwrite existing credentials.
2. For database-free operation, remove or leave `DATABASE_URL` empty. For database-backed operation, configure it and start PostgreSQL before the API.
3. Set `WEB_ORIGIN=http://localhost:5173` in the API environment.
4. Configure `apps/web/.env.hosted.local`:

```dotenv
VITE_APP_MODE=hosted
VITE_API_BASE_URL=/api/v1
```

Start the API in one terminal:

```sh
npm run dev:api
```

Start the frontend in another:

```sh
npm run dev:hosted
```

Open `http://localhost:5173` and check `http://localhost:3000/api/v1/health`. Vite proxies `/api/v1` to the local API (default port 3000).

### Optional database

```sh
docker compose up -d postgres
docker compose exec -T postgres psql -U planner -d endurance_route_planner < apps/api/database/migrations/001_initial_schema.sql
```

The migration command uses shell input redirection (CMD or a POSIX shell). PostGIS is enabled for a fresh Docker volume. See the API README for configuration and limitations.

## Public Render deployment

The initial public deployment is at https://endurance-route-planner.onrender.com/ on branch `deployment/render`. The Render Dockerfile builds both workspaces with hosted mode and a same-origin `/api/v1` base URL. Keep `ERP_RENDER_HOSTED=true`, `ERP_ACCESS_MODE=public`, `NODE_ENV=production` and the existing OAuth secrets in Render. Set `WEB_ORIGIN` to the public origin, `RWGPS_RETURN_URL` to the homepage with trailing slash, and register `RWGPS_REDIRECT_URI=https://endurance-route-planner.onrender.com/api/v1/integrations/ridewithgps/callback`. Leave `DATABASE_URL` unset for database-free operation. Optional rate-limit overrides and proxy trust are documented in the [API README](apps/api/README.md).

Render uses `/healthz` for readiness. See the [API configuration and security guidance](apps/api/README.md) and [frontend workspace guidance](apps/web/README.md).

### Geographic time-zone assets

Auto Compute uses versioned IANA clock rules and a separate geographic polygon dataset for route-derived time zones and fixed-local nighttime pacing. The generated polygon directory is deliberately excluded from Git. On a clean Render Docker build, a separate build stage downloads the pinned Timezone Boundary Builder 2026f archive over HTTPS, verifies it through `scripts/build-geographic-data.py` (archive, license and generated manifest SHA-256), and copies only the resulting same-origin assets into the web build. The build fails if generation or the complete public-to-dist asset comparison fails. The final runtime image needs neither Python nor the original archive. See the included `planning-geography/NOTICE.txt` and `ODbL-1.0` for attribution and licensing.

For local development, obtain the approved archive at the pinned URL in the generator. If the generated directory does not already exist, run from the repository root (substitute the actual archive location):

```cmd
python scripts\build-geographic-data.py "D:\path\to\timezones.geojson.zip"
npm run test:planning-geography-data
```

The generator requires Python 3.11 or later and refuses to overwrite an existing output directory. Keep generated files out of Git. The real-data test suite is separate from the normal regression suite; run both before release. For a clean hosted build rehearsal:

```cmd
for /f %i in ('git rev-parse HEAD') do set "ERP_CANDIDATE_COMMIT=%i"
docker build --build-arg RENDER_GIT_COMMIT=%ERP_CANDIDATE_COMMIT% -f deployment/render/Dockerfile -t erp:v1.3.0-candidate .
```

This command builds only a local image. It does not deploy or change Render. After a controlled deployment, verify that `/planning-geography/manifest.json`, its referenced zone assets and license/notice are served, and test automatic start-zone selection and fixed-local nighttime pacing with known routes.

### Deploy or update on Render

1. For a new deployment, choose New > Blueprint in the [Render dashboard](https://dashboard.render.com), connect the repository and select the branch containing `render.yaml`. The existing deployment already uses `deployment/render`; no new service is needed.
2. Configure the service environment as described above and in the API README. If the assigned hostname differs, update `WEB_ORIGIN`, `RWGPS_RETURN_URL`, `RWGPS_REDIRECT_URI` and the registered provider callback together. Render supplies `PORT`.
3. For source updates, run `npm run build` before committing and pushing to the connected branch. Allow automatic deployment or select Manual Deploy. Documentation-only changes do not require a build. Verify the intended commit is deployed.
4. Open the homepage in a private browser window, verify map rendering and check `/api/v1/health`. Free instances may sleep and cold starts may be slow.

Public access is the Blueprint default. To restore the shared HTTP Basic access gate, set `ERP_ACCESS_MODE=private`, configure `ERP_ACCESS_USER` and a strong `ERP_ACCESS_PASSWORD` of at least 24 characters, and persist the mode in `render.yaml` to avoid Blueprint reconciliation. Keep HTTPS enabled. Basic authentication is not individual account authentication. Public mode exposes anonymous planner and discovery endpoints; provider account routes still require OAuth. Basic rate limiting is included in the multi-user update, not a complete security audit.

The VPS deployment is independent of Render; do not set `ERP_RENDER_HOSTED=true` for the existing VPS startup. Browser storage is origin-specific; export important routes before moving between deployments.

## Local production testing (Windows CMD)

From the repository root, build both workspaces:

```cmd
scripts\build-local-production.cmd
```

In separate terminals, start the API and frontend:

```cmd
scripts\start-local-production-api.cmd
```

```cmd
scripts\start-local-production-web.cmd
```

Open `http://localhost:4173`. The build script selects hosted mode and embeds `http://localhost:3000/api/v1` in the frontend. The API startup script sets the production environment, port 3000, frontend CORS origin and OAuth return URL for local preview. The preview server is for local validation, not a public production web server. Database and OAuth configuration still come from the API environment.

## Checkpoint planning

Create and manage checkpoints, segment speeds and stop durations. Expand the checkpoint list for edit/delete actions; the Add controls and Checkpoint details table remain visible when collapsed.

### Auto Compute

1. Import or open a route, review its actual GPS distance and configure the ride start date/time and time limit. Auto Compute evaluates the full GPS track; it cannot shorten or extend the route to match an independent target distance.
2. Open Auto Compute, select Balanced speed and rest, Speed only, Rest only, or Assess existing plan. Set the desired finish buffer and rider pacing limits. Eligible rest stops and aid stations can be adjusted; Split and Finish stop durations remain fixed.
3. Review the start time zone, automatic sunset/sunrise (default), optional fixed local nighttime interval and maximum night moving speed. Resolve ambiguous start times explicitly. Elevation-aware pacing is optional; insufficient elevation coverage can block it. Select each checkpoint to configure any locks or arrival/departure constraints.
4. Validate configuration, calculate, and review the comparison, time-limit and buffer status, and diagnostics. The bounded search may not establish feasibility or prove the exact fastest plan; that is not proof that no feasible plan exists. Assess-only, unverified, stale, or objective-missing results cannot be applied.
5. Apply a verified result (confirm per-segment speeds when required) to save the active plan. Use My Routes to update a saved library copy. Undo Auto Compute above Checkpoint details restores the previous plan; Undo is single-level and session-scoped, and subsequent route edits can invalidate it.

Auto Compute does not require a routing or discovery API. Route-derived geographic time-zone lookup and fixed-local nighttime pacing require the generated geography assets. All calculations are planning estimates, not a promise of completion or safe riding conditions. See [Auto Compute design Wiki](https://github.com/georgedias/route_planner/wiki/Auto-Compute) and **? Help**.

## Environment configuration

| Variable | Location | Purpose |
|---|---|---|
| `VITE_APP_MODE` | Frontend `.env.*` | Local or hosted mode |
| `VITE_API_BASE_URL` | Frontend `.env.*` | API base URL |
| `VITE_WEB_ANALYTICS_ENABLED` | Frontend build | Optional analytics; disabled by default |
| `VITE_CLOUDFLARE_ANALYTICS_TOKEN` | Frontend build | Public Cloudflare site token |
| `PORT` | API environment | Listening port |
| `WEB_ORIGIN` | API environment | Allowed frontend origins |
| `DATABASE_URL` | API environment | Optional PostgreSQL connection |
| `DATABASE_SSL` | API environment | Database TLS setting |
| `ORS_ROUTING_ENABLED` | API environment | Enable production cycling routing |
| `ORS_API_KEY` / `HEIGIT_API_KEY` | API environment | Server-side routing credential |
| `ORS_BASE_URL` | API environment | Official routing base URL (default `https://api.heigit.org/openrouteservice`) |
| `ERP_POI_OVERPASS_PROVIDERS` | API environment | Ordered JSON registry of operator-approved HTTPS endpoints and geographic coverage |
| `ERP_POI_OVERPASS_MAX_DATA_AGE_HOURS` | API environment | Optional maximum permitted OSM data age (1–8760 whole hours) |
| `ERP_POI_DIAGNOSTICS` | API environment | Optional per-attempt diagnostics without query geometry or response bodies; default off |

Enhanced discovery is unavailable without a qualified provider. The [API README](apps/api/README.md#enhanced-poi-discovery--approved-provider-registry) documents registry syntax, legacy compatibility, coverage, provider qualification and local smoke probes. Configure approved runtime values on the API host (Render Environment for the hosted service), not in frontend settings or Git. Restart the API after a change. Traditional Rest Stops has separate Overpass configuration.

For the Render Docker deployment, set the two analytics variables in the service environment and rebuild the image to enable analytics. Do not use an ORS credential as the analytics token. See application Help for privacy details.

Vite values are embedded at build time; rebuild when changing production values. Use `.env.development.local` for default development and `.env.hosted.local` for hosted development. Never put API secrets in `VITE_*` variables or commit private environment files.

## Workspace commands

| Command | Purpose |
|---|---|
| `npm run dev` / `npm run dev:web` | Start default frontend development |
| `npm run dev:hosted` | Start hosted frontend development |
| `npm run dev:api` | Start API in watch mode |
| `npm run build:web` | Type-check and build frontend |
| `npm run build:api` | Build API |
| `npm run build` | Build frontend and API |
| `npm run preview --workspace=apps/web` | Preview built frontend |
| `npm run typecheck` | Type-check both workspaces |
| `npm run format` | Format source and documentation |
| `npm run format:check` | Check formatting |

## Automated testing

Run commands from the repository root after `npm install`. Use a supported Node.js version meeting the requirements above when running automated tests and coverage commands. The automated Ride with GPS suites use controlled provider responses and do not require live OAuth credentials, a running ERP API or a database. The HTTP suite starts its own local test server.

```sh
npm test
```

| Command | Purpose |
|---|---|
| `npm test` | Run all automated regression tests |
| `npm run test:backend` | Backend service and controller tests |
| `npm run test:http` | HTTP integration tests |
| `npm run test:frontend` | All frontend tests |
| `npm run test:validation` | Frontend validation and GPX conversion tests |
| `npm run test:workflow` | Frontend API client and import workflow tests |
| `npm run test:persistence` | Active route persistence tests |
| `npm run test:route-update` | Route modification tests |
| `npm run test:help` | Help content and search tests |
| `npm run test:integration` | Production GPX parser, Pinia store, persistence fallback and timeout integration |
| `npm run test:coverage` | Combined production TypeScript coverage |
| `npm run test:coverage:backend` | Backend-only coverage |
| `npm run test:coverage:frontend` | Frontend-only coverage |
| `npm run test:report` | Save combined coverage to `rwgps-workflow-test-results.txt` |
| `npm run verify` | Type-check, run all tests and build both workspaces |

For complete local verification, run:

```sh
npm run verify
npm run test:planning-geography-data
npm run test:report
```

`verify` stops at the first unsuccessful step. `test:report` overwrites the report file in the repository root; inspect it for failures and coverage results. Coverage commands exclude test infrastructure and report executed production TypeScript modules, not the entire Vue application or exact original TypeScript source-line coverage.

The timeout test intentionally waits approximately 20 seconds. Persistence tests cover localStorage fallback, not full IndexedDB or browser reload wiring.

## Integrations

### Ride with GPS (import only)

The NestJS API handles OAuth and read-only route listing/detail retrieval. The browser receives an encrypted HttpOnly session cookie; the OAuth token and client secret are not exposed to Vue code. No route upload, modification, deletion or synchronization is implemented. Imported routes remain in browser storage, not in the Ride with GPS account or hosted route storage.

The route library combines account and pinned routes, deduplicates by route ID, and supports source and visibility filters, name search and pagination. Direct import accepts a standard HTTPS Ride with GPS route URL or numeric ID, including accessible routes discovered through Explore without pinning first. Members-only routes require provider authorization. Partial retrieval warnings indicate potentially incomplete results.

Register an OAuth client with an exact callback URI and configure `RWGPS_API_KEY`, `RWGPS_CLIENT_ID`, `RWGPS_CLIENT_SECRET`, `RWGPS_REDIRECT_URI`, `RWGPS_RETURN_URL`, `RWGPS_SESSION_ENCRYPTION_KEY` and `RWGPS_STATE_SECRET` on the API host. Generate two independent secrets using `openssl rand -base64 32`. Set exact allowed frontend origins and use HTTPS for deployment. Prefer same-site frontend and API domains for credentialed cookie requests. See the API README for additional details.

## Guest and connected workspaces

The profile menu shows Guest or the authenticated Ride with GPS display name. Connect using your own provider login; developer credentials are shared server-side. Existing guest routes retain their original storage keys. Each connected account has a separate active route and My Routes library keyed by its authenticated numeric account ID. Connect/disconnect saves the current workspace and reloads the page to select the appropriate workspace. Copy guest routes explicitly from the profile menu; the guest active route and saved library are copied as new saved entries, and repeated copying may create duplicates. Disconnect does not delete local routes.

At startup ERP attempts to resolve account identity before restoring the workspace. If identity lookup fails, it loads Guest and displays a warning; reload to retry. Open tabs retain their original workspace until reload. Settings remain browser-wide. Storage is scoped to origin and browser profile, is not encrypted by ERP, and is not a security boundary. Use separate browser profiles on shared computers; export important routes before clearing site data. No cross-device synchronization or server route storage is implemented. The profile menu includes a privacy notice explaining cookies, browser storage and upstream map/discovery requests.

### Point of interest discovery

**Traditional Rest Stops** remains the default. Search the sampled route for convenience stores/supermarkets, fuel stations, cafés/restaurants, public toilets and drinking water. Radii are 500 m, 1 km, 2 km and 5 km, shown in the current distance units. This mode uses the existing Overpass endpoint variables.

**Enhanced POI Discovery** supports six categories (food and hydration, medical and emergency, accommodation and rest, cycling services, public transportation, general services) and 36 mapped entity types. Select one of seven presets or individual types. Search the entire route, between checkpoints, or around selected checkpoints independently. Standard radii are 0.25, 0.50, 1.00, 2.00 and 5.00 miles (converted for kilometres); restoring defaults retains the traditional 1 km physical radius.

- An operator-approved provider registry chooses an eligible endpoint for each buffered route section, with bounded failover, freshness checks and explicit complete/partial/unavailable outcomes.
- Up to 20,000 points, 5,000 km, four upstream attempts including retries, and 500 candidates per enhanced search. Longer searches can return partial results. Both modes share the upstream rate limit; polar and date-line-crossing enhanced search scopes are unsupported.
- Clicking or discovering a place does not modify the route. Choose Add new stop to insert a checkpoint at a selected route occurrence, directly if within 1 m of the route, or via a calculated out-and-back. Alternatively use Modify existing checkpoint for relocation. Off-route Apply requires production cycling routing, and valid preview/persistence; test geometry cannot be applied.
- Discovery is not a live business directory. A complete empty search means no matching mapped places returned, not that no facility exists. Distance is geographic proximity, not riding distance. Verify supplies, opening hours and access independently; use a manually selected destination when a known place is missing.

Only explicitly planned stops participate in Auto Compute. Selected search geometry is sent to the API and configured providers; keep OSM attribution visible. See the [POI Discovery design Wiki](https://github.com/georgedias/route_planner/wiki/POI-Discovery) and [API configuration](apps/api/README.md#enhanced-poi-discovery--approved-provider-registry).

## Architecture and deployment status

`packages/shared/src/route.ts` defines the shared domain model. The Vue/Pinia route store is the source of truth for route state. Auto Compute uses versioned planning contracts, immutable snapshots, time-dependent simulation, bounded optimization and a dedicated Web Worker; verified Apply and Undo use durable route transactions. Canonical distances and speeds are kilometres and kilometres/hour; conversion occurs at the UI boundary. The optional database foundation does not provide hosted account-owned route storage.

Build the API container from the repository root with `docker build -f apps/api/Dockerfile .`. Configure `PORT`, `WEB_ORIGIN`, optional database variables and integration secrets in the hosting environment. Use HTTPS and appropriate operational security controls. Public planning and individual Ride with GPS OAuth are supported, but ERP does not provide general server-side user accounts or account-owned route storage. Review production security and operational controls before expanding public usage.

## Active route persistence

Both local and hosted modes restore the browser working route before mounting and autosave changes independently of My Routes. Use Load Demo route in the planner footer to replace the working route after confirmation. Storage is scoped to browser profile, origin and guest or connected account workspace; it is not hosted account storage. Export important work before clearing browser data. IndexedDB is primary; a best-effort synchronous recovery snapshot is used during saves. Very large routes may exceed localStorage quota; allow time for IndexedDB commits before closing. Concurrent tabs are not coordinated.

## Production operations and issue reporting

- [Production application](https://endurance-route-planner.onrender.com/)
- [Project website](https://georgedias.github.io/route_planner/)
- [System Status](https://stats.uptimerobot.com/Jokvybmb5b) — three UptimeRobot Free monitors at five-minute intervals, with downtime and recovery email notifications, accepted December 8, 2026.
- [GitHub Issues](https://github.com/georgedias/route_planner/issues) — official issue tracker; see [contributor guidance](CONTRIBUTING.md) and [private security reporting](SECURITY.md).

Review Render CPU, memory, bandwidth, HTTP 429 metrics and logs weekly; review OAuth functionality monthly and after relevant changes. Database remains disabled by design.

### Security considerations

See [SECURITY.md](SECURITY.md) for reporting and the API documentation for operational safeguards.
