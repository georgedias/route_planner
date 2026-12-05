# Endurance Route Planner (ERP)

A Vue 3 and TypeScript application for planning endurance cycling routes, checkpoint schedules, riding speeds and stops. The npm-workspaces monorepo includes a NestJS API for integrations and optional PostgreSQL/PostGIS infrastructure. Route planning calculations remain in the frontend.

## Current capabilities

- GPX 1.1 and Garmin TCX route import, preserving original waypoint names and coordinates.
- MapLibre GL maps with OpenStreetMap attribution, elevation profile and automatic route fitting.
- Miles or kilometres, editable target distance independent of imported geometry, and distance mismatch warnings.
- Overall or per-segment riding speeds, ride start date/time, time limits, arrival/departure schedules and stop durations.
- Split, Rest Stop and Aid Station checkpoints, with a protected Finish checkpoint.
- Browser persistence using IndexedDB with localStorage fallback.
- GPX export with versioned planner metadata for round-trip restoration of checkpoint types, names, distances, speeds, durations and ride settings.
- Import-only Ride with GPS OAuth integration and OpenStreetMap rest stop discovery through the API.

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

- Node.js 20.19+ or 22.12+ (use a supported Node.js release).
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

Hosted mode runs the frontend and API separately. It is not yet a multi-user hosted route-storage service.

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

Use the sidebar Add Split, Rest Stop or Aid Station buttons to open a configuration dialog with the corresponding type and default name. The type is locked, the name is editable, and distance is initially blank. Clicking the route opens the dialog with a calculated distance and Split selected; the user may change the type to Rest Stop or Aid Station. Finish is not offered for new checkpoints. Off-route clicks do not create checkpoints.

The dialog accepts a name, distance from route start, average speed for the preceding segment and stop duration. Split defaults to zero minutes; Rest Stop and Aid Station default to 15 minutes. Changing a map-created checkpoint type updates default names and durations without overwriting customized values. Distance and speed are preserved. Segment speeds apply in per-segment speed mode; stop duration is added after arrival.

When a proposed checkpoint conflicts with the configured proximity threshold, the user can cancel, edit its location or replace the existing checkpoint. Replacement retains the existing ID and checkpoint count, cannot replace Finish, and is blocked when multiple conflicts exist. Route geometry is not changed. Validation errors are confined to the editor and clear when it closes. Discovered rest stops prepopulate the editor with their place information and approximate route distance.

## Environment configuration

| Variable | Location | Purpose |
|---|---|---|
| `VITE_APP_MODE` | Frontend `.env.*` | Local or hosted mode |
| `VITE_API_BASE_URL` | Frontend `.env.*` | API base URL |
| `PORT` | API environment | Listening port |
| `WEB_ORIGIN` | API environment | Allowed frontend origins |
| `DATABASE_URL` | API environment | Optional PostgreSQL connection |
| `DATABASE_SSL` | API environment | Database TLS setting |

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

Run commands from the repository root after `npm install`. Use Node.js 22.12+ (or a newer supported release) for the coverage filtering options. The automated Ride with GPS suites use controlled provider responses and do not require live OAuth credentials, a running ERP API or a database. The HTTP suite starts its own local test server.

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
| `npm run test:integration` | Production GPX parser, Pinia store, persistence fallback and timeout integration |
| `npm run test:coverage` | Combined production TypeScript coverage |
| `npm run test:coverage:backend` | Backend-only coverage |
| `npm run test:coverage:frontend` | Frontend-only coverage |
| `npm run test:report` | Save combined coverage to `rwgps-workflow-test-results.txt` |
| `npm run verify` | Type-check, run all tests and build both workspaces |

Before accepting an implementation increment, run:

```sh
npm run verify
npm run test:report
```

`verify` stops at the first unsuccessful step. `test:report` overwrites the report file in the repository root; inspect it for failures and coverage results. Coverage commands exclude test infrastructure and report executed production TypeScript modules, not the entire Vue application or exact original TypeScript source-line coverage.

The Phase III-C.2 baseline passed 135 automated tests (37 backend, 25 HTTP, 43 frontend validation and 30 frontend workflow), with no failures or skips. Phase III-C.3 adds eight integration tests (143 expected total, pending local acceptance). Run `npm install` to install the new test-only jsdom dependency and update the lockfile, then `npm run test:integration`. The timeout test intentionally waits approximately 20 seconds. The persistence test covers localStorage fallback, not IndexedDB or browser reload wiring. Public deployment validation remains outstanding.

## Integrations

### Ride with GPS (import only)

The NestJS API handles OAuth and read-only route listing/detail retrieval. The browser receives an encrypted HttpOnly session cookie; the OAuth token and client secret are not exposed to Vue code. No route upload, modification, deletion or synchronization is implemented. Imported routes remain in browser storage, not in the Ride with GPS account or hosted route storage.

The route library combines account and pinned routes, deduplicates by route ID, and supports source and visibility filters, name search and pagination. Direct import accepts a standard HTTPS Ride with GPS route URL or numeric ID, including accessible routes discovered through Explore without pinning first. Members-only routes require provider authorization. Partial retrieval warnings indicate potentially incomplete results. The user verified 23 routes (4 account, 19 pinned; 15 public, 8 Members) after the RWGPS-013 correction. Subsequent frontend functional acceptance confirmed route library and import behavior.

Register an OAuth client with an exact callback URI and configure `RWGPS_API_KEY`, `RWGPS_CLIENT_ID`, `RWGPS_CLIENT_SECRET`, `RWGPS_REDIRECT_URI`, `RWGPS_RETURN_URL`, `RWGPS_SESSION_ENCRYPTION_KEY` and `RWGPS_STATE_SECRET` on the API host. Generate two independent secrets using `openssl rand -base64 32`. Set exact allowed frontend origins and use HTTPS for deployment. Prefer same-site frontend and API domains for credentialed cookie requests. See the API README for additional details. Local development and production hosted OAuth workflows passed user testing. Automated OAuth security and frontend workflow tests have passed; public HTTPS deployment remains pending.

### Rest Stop Discovery

Search the route corridor for convenience stores/supermarkets, fuel stations, cafés/restaurants, public toilets and drinking-water points at radii of 500 m, 1 km, 2 km or 5 km. Results are shown on the map and discovery panel. Adding a result does not alter the route geometry.

The API uses configurable Overpass endpoints (`OVERPASS_API_URLS`, legacy `OVERPASS_API_URL`, and `OVERPASS_USER_AGENT`), bounded retries, a five-minute in-memory cache and a six-upstream-attempts-per-minute limit per process. Route coordinates are transmitted to the configured service. Distances are straight-line estimates, not road detours; mapped amenities and opening hours may be incomplete or outdated. Hosted integration validation remains pending.

## Architecture and deployment status

`packages/shared/src/route.ts` defines the shared domain model. The Vue/Pinia route store is the single planning calculation engine. Canonical distances and speeds are kilometres and kilometres/hour; conversion occurs at the UI boundary. The optional database foundation does not provide hosted account-owned route storage.

Build the API container from the repository root with `docker build -f apps/api/Dockerfile .`. Configure `PORT`, `WEB_ORIGIN`, optional database variables and integration secrets in the hosting environment. Use HTTPS and appropriate operational security controls. ERP account authentication, authorization, hosted route persistence and production security are not complete; do not expose the scaffold as a production multi-tenant service.

### Validation baseline — December 3, 2026

The checkpoint refinement passed all 25 user-reported local acceptance tests, including development and production hosted modes, checkpoint creation and replacement, validation cleanup, map fitting and the Austin demo. This is local validation, not certification of public deployment.

Next milestones: production route-store integration tests, final security and coverage review, remaining regression checks, hosted Overpass validation, route rebuilding/optional rerouting validation, and Render deployment acceptance testing.

## Active route persistence (Phase III-D.2c.1a)

Both local and hosted modes restore the browser working route before mounting and autosave changes independently of My Routes. Use Load Demo route in the planner footer to replace the working route after confirmation. Storage is scoped to browser profile and origin; it is not hosted account storage. Export important work before clearing browser data. IndexedDB is primary; a best-effort synchronous recovery snapshot is used during saves. Very large routes may exceed localStorage quota; allow time for IndexedDB commits before closing. Concurrent tabs are not coordinated. Run `npm run test:persistence` (14 tests), `npm run verify` (157 expected tests), and `npm run test:report`. Browser refresh, actual IndexedDB and hosted runtime acceptance remain manual verification tasks.
