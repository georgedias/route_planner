# Endurance Route Planner (ERP)

**v1.1.0 — Consolidated Performance and Functional Enhancements (December 10, 2026).** [Official release](https://github.com/georgedias/route_planner/releases/tag/v1.1.0). Previous stable releases: v1.0.0 and v1.0.1.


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

Render uses `/healthz` for readiness. The public `/api/v1/health` returned HTTP 200 with `database: not_configured` and `postgis: null` on December 7, 2026. The corrected OpenStreetMap referrer policy was confirmed in that response. Retain MapLibre/OpenStreetMap for light use subject to the tile usage policy; consider a configurable provider such as MapTiler if traffic grows. See the [API configuration and security guidance](apps/api/README.md) and [frontend workspace guidance](apps/web/README.md). The five multi-user production acceptance checks and four profile UI refinement checks passed by user report on December 7, 2026.

### Deploy or update on Render

1. For a new deployment, choose New > Blueprint in the [Render dashboard](https://dashboard.render.com), connect the repository and select the branch containing `render.yaml`. The existing deployment already uses `deployment/render`; no new service is needed.
2. Configure the service environment as described above and in the API README. If the assigned hostname differs, update `WEB_ORIGIN`, `RWGPS_RETURN_URL`, `RWGPS_REDIRECT_URI` and the registered provider callback together. Render supplies `PORT`.
3. For source updates, run `npm run build` before committing and pushing to the connected branch. Allow automatic deployment or select Manual Deploy. Documentation-only changes do not require a build. Verify the intended commit is deployed.
4. Open the homepage in a private browser window, verify map rendering and check `/api/v1/health`. Free instances may sleep and cold starts may be slow.

Public access is the Blueprint default. To restore the shared HTTP Basic access gate, set `ERP_ACCESS_MODE=private`, configure `ERP_ACCESS_USER` and a strong `ERP_ACCESS_PASSWORD` of at least 24 characters, and persist the mode in `render.yaml` to avoid Blueprint reconciliation. Keep HTTPS enabled. Basic authentication is not individual account authentication. Public mode exposes anonymous planner and discovery endpoints; provider account routes still require OAuth. Basic rate limiting is included in the multi-user update, not a complete security audit.

The VPS deployment is independent of Render; do not set `ERP_RENDER_HOSTED=true` for the existing VPS startup. Browser storage is origin-specific; export important routes before moving between deployments.

### Multi-user deployment acceptance

All five production acceptance checks passed by user report on December 7, 2026: guest preservation, OAuth identity/import/save, disconnect/reconnect restoration, independent accounts, and map/health. All four profile UI checks also passed: themed copy dialog, cancellation, preservation of originals and profile alignment. No new mandatory environment variables or dependencies are introduced.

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
| `npm run test:persistence` | Active route persistence tests |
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

The accepted Phase III baseline passed 157 automated tests (37 backend, 25 HTTP, 43 frontend validation, 30 frontend workflow, eight integration and 14 active-route persistence). Phase III was closed by user acceptance. These results predate the multi-user changes and are not a new regression result. The timeout test intentionally waits approximately 20 seconds. Persistence tests cover localStorage fallback, not full IndexedDB or browser reload wiring.

## Integrations

### Ride with GPS (import only)

The NestJS API handles OAuth and read-only route listing/detail retrieval. The browser receives an encrypted HttpOnly session cookie; the OAuth token and client secret are not exposed to Vue code. No route upload, modification, deletion or synchronization is implemented. Imported routes remain in browser storage, not in the Ride with GPS account or hosted route storage.

The route library combines account and pinned routes, deduplicates by route ID, and supports source and visibility filters, name search and pagination. Direct import accepts a standard HTTPS Ride with GPS route URL or numeric ID, including accessible routes discovered through Explore without pinning first. Members-only routes require provider authorization. Partial retrieval warnings indicate potentially incomplete results. The user verified 23 routes (4 account, 19 pinned; 15 public, 8 Members) after the RWGPS-013 correction. Subsequent frontend functional acceptance confirmed route library and import behavior.

Register an OAuth client with an exact callback URI and configure `RWGPS_API_KEY`, `RWGPS_CLIENT_ID`, `RWGPS_CLIENT_SECRET`, `RWGPS_REDIRECT_URI`, `RWGPS_RETURN_URL`, `RWGPS_SESSION_ENCRYPTION_KEY` and `RWGPS_STATE_SECRET` on the API host. Generate two independent secrets using `openssl rand -base64 32`. Set exact allowed frontend origins and use HTTPS for deployment. Prefer same-site frontend and API domains for credentialed cookie requests. See the API README for additional details. Local development and production hosted OAuth workflows passed user testing. Automated OAuth security and frontend workflow tests passed on the earlier baseline. Public HTTPS deployment and multi-user OAuth acceptance were confirmed by the user on December 7, 2026.

## Guest and connected workspaces

The profile menu shows Guest or the authenticated Ride with GPS display name. Connect using your own provider login; developer credentials are shared server-side. Existing guest routes retain their original storage keys. Each connected account has a separate active route and My Routes library keyed by its authenticated numeric account ID. Connect/disconnect saves the current workspace and reloads the page to select the appropriate workspace. Copy guest routes explicitly from the profile menu; the guest active route and saved library are copied as new saved entries, and repeated copying may create duplicates. Disconnect does not delete local routes.

At startup ERP attempts to resolve account identity before restoring the workspace. If identity lookup fails, it loads Guest and displays a warning; reload to retry. Open tabs retain their original workspace until reload. Settings remain browser-wide. Storage is scoped to origin and browser profile, is not encrypted by ERP, and is not a security boundary. Use separate browser profiles on shared computers; export important routes before clearing site data. No cross-device synchronization or server route storage is implemented. The profile menu includes a privacy notice explaining cookies, browser storage and upstream map/discovery requests.

### Rest Stop Discovery

Search the route corridor for convenience stores/supermarkets, fuel stations, cafés/restaurants, public toilets and drinking-water points at radii of 500 m, 1 km, 2 km or 5 km. Results are shown on the map and discovery panel. Adding a result does not alter the route geometry.

The API uses configurable Overpass endpoints (`OVERPASS_API_URLS`, legacy `OVERPASS_API_URL`, and `OVERPASS_USER_AGENT`), bounded retries, a five-minute in-memory cache and a six-upstream-attempts-per-minute limit per process. Route coordinates are transmitted to the configured service. Distances are straight-line estimates, not road detours; mapped amenities and opening hours may be incomplete or outdated. Normal hosted discovery and rest stop selection passed production smoke verification by user report.

## Architecture and deployment status

`packages/shared/src/route.ts` defines the shared domain model. The Vue/Pinia route store is the single planning calculation engine. Canonical distances and speeds are kilometres and kilometres/hour; conversion occurs at the UI boundary. The optional database foundation does not provide hosted account-owned route storage.

Build the API container from the repository root with `docker build -f apps/api/Dockerfile .`. Configure `PORT`, `WEB_ORIGIN`, optional database variables and integration secrets in the hosting environment. Use HTTPS and appropriate operational security controls. Public planning and individual Ride with GPS OAuth are supported, but ERP does not provide general server-side user accounts or account-owned route storage. Review production security and operational controls before expanding public usage.

### Validation baseline — December 3, 2026

The checkpoint refinement passed all 25 user-reported local acceptance tests, including development and production hosted modes, checkpoint creation and replacement, validation cleanup, map fitting and the Austin demo. This is local validation, not certification of public deployment.

Current milestone: V-C.7.6 documentation closeout. Phases I–IV and initial V-A and V-B activities are accepted. V-C security implementation and release verification are accepted; V-D follows documentation acceptance.

## Active route persistence (Phase III-D.2c.1a)

Both local and hosted modes restore the browser working route before mounting and autosave changes independently of My Routes. Use Load Demo route in the planner footer to replace the working route after confirmation. Storage is scoped to browser profile, origin and guest or connected account workspace; it is not hosted account storage. Export important work before clearing browser data. IndexedDB is primary; a best-effort synchronous recovery snapshot is used during saves. Very large routes may exceed localStorage quota; allow time for IndexedDB commits before closing. Concurrent tabs are not coordinated. Run `npm run test:persistence` (14 tests), `npm run verify`, and `npm run test:report`. The 157-test count refers to the earlier accepted baseline. Hosted guest/account restoration and independent account behavior passed user-reported production acceptance; internal IndexedDB behavior was not independently instrumented.

## Production operations and issue reporting

- [Production application](https://endurance-route-planner.onrender.com/)
- [Project website](https://georgedias.github.io/route_planner/)
- [System Status](https://stats.uptimerobot.com/Jokvybmb5b) — three UptimeRobot Free monitors at five-minute intervals, with downtime and recovery email notifications, accepted December 8, 2026.
- [GitHub Issues](https://github.com/georgedias/route_planner/issues) — official issue tracker; see [contributor guidance](CONTRIBUTING.md) and [private security reporting](SECURITY.md).

Review Render CPU, memory, bandwidth, HTTP 429 metrics and logs weekly; review OAuth functionality monthly and after relevant changes. The initial resource assessment showed approximately 24% memory and 0–1% CPU utilization over 12 hours. These are initial observations, not long-term guarantees. Database remains disabled by design. ERP-ENH-006 is closed; ERP-ENH-005 remains open.

### Accepted security maintenance release

The release retains existing dependency versions and rate thresholds, adds bounded Overpass responses (4 MiB), HTTPS-only configured Overpass URLs without redirects, sanitized upstream error logging, explicit JSON (1 MiB) and form (100 KiB) body limits, hosted HTTPS origin validation, camera/microphone restrictions, framework header removal and sampled rate-limit rejection telemetry. Proxy trust remains unchanged pending topology validation. OAuth disconnect distinguishes local session removal from confirmed provider revocation. CSP, HSTS ownership, PKCE support, distributed revocation, container scanning and database TLS verification remain separate follow-up items.

On December 10, 2026, v1.0.1 was accepted as the then-current production baseline by user report: all six regression/deployment checks, eight production smoke checks and eight release publication checks passed. Both npm audits reported zero vulnerabilities. This does not establish container vulnerability status. The verified production commit was tagged and the stable GitHub release published; v1.0.0 remains preserved. No independent live verification is claimed.

| Identifier | Activity | Disposition |
|---|---|---|
| ERP-SEC-001 | OAuth PKCE support | Open |
| ERP-SEC-002 | Stateless session revocation | Accepted residual risk |
| ERP-SEC-003 | Disconnect and session cleanup | Resolved |
| ERP-SEC-004 | HTTP headers | Partial; CSP and HSTS ownership remain |
| ERP-SEC-005 | Trusted origins | Resolved |
| ERP-SEC-006 | Overpass response safeguards | Resolved |
| ERP-SEC-007 | Log sanitization | Resolved |
| ERP-SEC-008 | Container vulnerability scanning | Open |
| ERP-SEC-009 | Database TLS verification | Deferred to V-F before activation |
| ERP-SEC-010 | Request body limits | Resolved |
| ERP-ENH-005 | Rate limiting and proxy trust | Partial; topology validation remains |

## v1.1.0 enhancements

- ERP-ENH-007: Select the application branding to open About; the footer displays the version. About provides build date, revision, operating mode and project links; close with the close button or Escape.
- ERP-ENH-008: Miles use feet for elevation; kilometers use meters. Elevation statistics and interactive profile labels update immediately without changing canonical meter data or route geometry. Gradient remains a percentage.
- ERP-ENH-009: Ride with GPS supports 10, 25, 50 or 100 routes per page (default 25), saved preference, search and Source/Visibility filters. Changing filters or page size resets pagination. Refresh retrieves a fresh library; eligible requests reuse bounded snapshots.
- ERP-PERF-001: Separate framework and mapping bundles and defer Help and About loading.

## v1.1.0 release verification

The stable release was published on December 10, 2026. Production commit: `998bd3c331150b655b8e2ecf099c52a9f0580c19`; build timestamp: `2026-12-10T20:03:05.027Z`; API environment: `hosted`. The production health and version endpoints returned HTTP 200 with the expected revision. The release tag identifies the deployed commit, not the main merge commit. The previous v1.0.0 and v1.0.1 tags remain preserved by acceptance.

Verification: 175/175 automated tests passed; 38/38 release requirements passed or accepted by disposition; 16/16 UI checks and 28/28 production smoke checks accepted. Dependency audits and the single Render deployment were accepted by the maintainer. No new database or infrastructure was introduced. Browser workflows and release publication are maintainer-confirmed.

### Performance dispositions

| Metric | v1.0.1 | v1.1.0 |
|---|---:|---:|
| Main application JS (kB) | 1157.37 | 113.38 |
| Comparable eager JS gzip (kB) | 317.95 | 315.40 |
| Observed frontend build (s) | 6.08 | 3.02 |

Framework and MapLibre bundles are separated; Help and About are deferred. The main chunk reduction of 90.20% is not a total download reduction. The 0.80% compressed eager JS reduction falls short of the 15% objective; total generated assets increased approximately 0.58% using rounded build output. Both deviations are accepted. The MapLibre chunk warning remains. Startup median was 100 ms in both small samples; no controlled startup or map-rendering benchmark is claimed.

[Official v1.1.0 release](https://github.com/georgedias/route_planner/releases/tag/v1.1.0)
