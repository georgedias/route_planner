# Endurance Route Planner

A Vue 3 + TypeScript endurance route planner organized as an npm-workspaces monorepo. The local planner remains standalone; the hosted architecture adds a NestJS REST API and PostgreSQL/PostGIS without creating a second route-calculation implementation.

## Repository structure

```text
endurance-route-planner/
├── apps/
│   ├── web/                 # Vue 3 + Vite application
│   └── api/                 # NestJS REST API
├── packages/
│   └── shared/              # Shared route domain model and types
├── docker-compose.yml       # Optional local PostGIS database
├── package.json             # npm workspaces and root commands
└── README.md
```

## Requirements

- Node.js 20.19+ (or 22.12+)
- npm 10+
- Docker Desktop / Docker Engine only when running the optional API database

## Install workspaces

Run once from the repository root:

```bash
npm install
```

## Run the local planner

```bash
npm run dev
```

The default `VITE_APP_MODE=local` runs without accounts, a backend, or PostgreSQL. The active route is saved in this browser using IndexedDB (with localStorage as a compatibility fallback). GPX and TCX import are supported; GPX export includes checkpoint waypoints plus versioned planner metadata for round-trip restoration of the ride start date/time, target distance and units, time limit, overall/split speed mode, overall speed, clock format, and per-checkpoint speeds and stop durations. The local application does not require Docker. Local changes are automatically saved to the browser profile; reopening the app at the same origin restores the last active route, including checkpoints. Browser private sessions, cleared site data, or switching browser profiles/origins do not share that local database.

## Run the NestJS API foundation (optional)

In a second terminal, from the repository root:

```bash
cp apps/api/.env.example apps/api/.env
docker compose up -d postgres
npm run dev:api
```

The health endpoint is `http://localhost:3000/api/v1/health`. Apply the initial schema after the database starts:

```bash
docker compose exec -T postgres psql -U planner -d endurance_route_planner < apps/api/database/migrations/001_initial_schema.sql
```

The PostGIS extension is enabled automatically for a fresh Docker volume. The database is optional and is not used by local mode.

### How to start Hosted Mode in Develpoment

We need Docker running before starting the API.

#### Normal startup sequence are:

**Terminal 1 — Database (Docker)**

```bash
docker start endurance-route-planner-postgres
```

**Terminal 2 — API**

```bash
cd /d E:\route_planner
npm run dev:api
```

**Terminal 3 — Frontend**

```bash
cd /d E:\route_planner
npm run dev
```

## Application Settings (Vite and Database)

| Variable            | Correct location | Reason                             |
| ------------------- | ---------------- | ---------------------------------- |
| `VITE_APP_MODE`     | apps/web/.env.*  | Selects Local or Hosted Mode       |
| `VITE_API_BASE_URL` | apps/web/.env.*  | Determines the API address         |
| `PORT`              | apps/api/.env    | Controls the NestJS listening port |
| `WEB_ORIGIN`        | apps/api/.env    | Controls allowed CORS origins      |
| `DATABASE_URL`      | apps/api/.env    | Database connection information    |
| `DATABASE_SSL`      | apps/api/.env    | Database SSL configuration         |

These variables control the application's runtime environment, not the user's preferences.
Vite variables are embedded into the frontend at build/startup time.

## Workspace commands (start, build, format)

| Command                                | Purpose                                 |
| -------------------------------------- | --------------------------------------- |
| `npm run dev`                          | Start Vue/Vite local planner            |
| `npm run dev:web`                      | Explicit start frontend (same as `dev`) |
| `npm run dev:api`                      | Start NestJS in watch mode (API server) |
| `npm run build:web`                    | Build Vue application (frontend)        |
| `npm run build:api`                    | Build NestJS API                        |
| `npm run build`                        | Build shared package, frontend and API  |
| `npm run preview --workspace=apps/web` | Preview the Production frontend         |
| `npm run typecheck`                    | Type-check frontend and API             |
| `npm run format`                       | Format all workspace source and docs    |
| `npm run format:check`                 | Check formatting                        |

## Workspace commands (run)

### Local Mode

| Command           | Purpose                                               |
| ----------------- | ----------------------------------------------------- |
| `npm run dev`     | Start Vue/Vite local planner                          |
| `npm run dev:web` | Same as `dev` (loads apps\web\.env.development.local) |

Runs on:

http://localhost:5173

### Hosted Mode

Hosted Mode requires the API server and frontend to run separately.

| Command              | Purpose                                           |
| -------------------- | ------------------------------------------------- |
| `npm run dev:hosted` | Start frontend (loads apps\web\.env.hosted.local) |
| `npm run dev:api`    | Start NestJS in watch mode (API server)           |
| `npm run build:web`  | Build Vue application                             |
| `npm run build:api`  | Build NestJS API                                  |
| `npm run build`      | Build shared package, frontend and API            |

**Important:**

`VITE_APP_MODE` and `VITE_API_BASE_URL` are Vite environment variables. They must be configured before building the frontend so their values are included in the production build.
These variables are configure in the `apps/web/.env.development.local` and `apps/web/.env.hosted.local` files.

## Architecture and compatibility

- **Shared domain model:** `packages/shared/src/route.ts` defines route, checkpoint, speed and distance types. Frontend code imports it through `@endurance-route-planner/shared`.
- **Shared calculations:** the Vue/Pinia route store remains the single calculation engine. The API persists the same domain values; it must not introduce a second distance or schedule calculator.
- **Local mode:** browser IndexedDB persistence; no login, API or SQL database. GPX/TCX import and GPX export are available. GPX exports preserve checkpoint type, name, distance, stop duration and segment speed, plus planner settings (ride date/time, target distance, units, time limit, speed mode and overall speed) in versioned planner-specific extensions.
- **Hosted mode:** Vue frontend + NestJS REST API + PostgreSQL/PostGIS. Authentication, account-owned route endpoints and production security controls are not implemented yet; do not expose the scaffold publicly.
- **Ride with GPS:** not connected yet. The planned integration supports optional local companion authorization and per-user hosted OAuth.
- **Canonical units:** route distances are stored in kilometres and speeds in kilometres/hour. Unit conversion happens at the UI boundary.

## Existing planner functionality retained

- GPX 1.1 track and waypoint import, plus Garmin TCX course/trackpoint and CoursePoint import
- Original imported waypoint names and coordinates preserved
- Route geometry remains unchanged when target distance is edited
- Kilometre/mile display, overall or per-segment speed planning
- Checkpoint scheduling, weekday, arrival/departure, and stoppage-time estimates
- Local browser persistence, GPX checkpoint round-trip export/import, map and elevation profile

## Hosted deployment notes

The NestJS container must be built from the repository root using `docker build -f apps/api/Dockerfile .`. Set `DATABASE_URL`, `DATABASE_SSL`, `WEB_ORIGIN`, and `PORT` in the hosting environment. The Ride with GPS integration has its own encrypted OAuth session cookie, but this does not implement Endurance Route Planner account authentication or hosted route persistence. Do not treat the broader API as a production multi-tenant route backend until those features, migrations, and operational backups are implemented.

## Ride with GPS import-only integration

Ride with GPS account connection is performed by the NestJS API, not by the browser. The browser receives only an encrypted, HttpOnly session cookie; the OAuth access token and client secret are never exposed to Vue code. The integration exposes read-only route listing and route-detail retrieval. It deliberately has no route create, update, delete, upload, or synchronization operations.

### Ride with GPS developer setup

1. Create an OAuth API client in your Ride with GPS developer settings. Configure its redirect URI to exactly match `RWGPS_REDIRECT_URI`.
2. Configure the following variables on the secure API host (never in frontend `VITE_*` variables): `RWGPS_API_KEY`, `RWGPS_CLIENT_ID`, `RWGPS_CLIENT_SECRET`, `RWGPS_REDIRECT_URI`, `RWGPS_RETURN_URL`, `RWGPS_SESSION_ENCRYPTION_KEY`, and `RWGPS_STATE_SECRET`.
3. Generate two independent secrets with `openssl rand -base64 32`. Use one for `RWGPS_SESSION_ENCRYPTION_KEY` and one for `RWGPS_STATE_SECRET`.
4. Set `WEB_ORIGIN` to the exact frontend origin(s), comma-separated if required. The OAuth return URL should be the frontend origin/root. Deploy the API behind HTTPS.
5. For the deployed Local Mode frontend, set `VITE_API_BASE_URL` to the HTTPS API base, for example `https://api.example.com/api/v1`, then rebuild the frontend. For local development, `/api/v1` uses the Vite proxy and the local Nest API.

The frontend and API should be on the same site (for example `app.example.com` and `api.example.com`) so the secure session cookie is available to credentialed API requests. Do not commit API secrets or production environment files.

Imported track geometry and supported Ride with GPS points of interest are converted into the planner's route format. The active route is persisted by the existing Local Mode browser repository; it is not saved to the Ride with GPS account or to Hosted route storage.

## Rest Stop Discovery (preview)

The Route Planner includes an initial Rest Stop Discovery workflow backed by the NestJS API and OpenStreetMap's Overpass API. Search the imported route corridor for convenience stores/supermarkets, fuel stations, cafés/restaurants, public restrooms, and drinking-water points using a 500 m, 1 km, 2 km, or 5 km radius. Results are displayed on the map and in the discovery panel. Adding a result creates a Rest Stop checkpoint at its approximate position along the route; it does not change the route geometry.

The API defaults to `https://overpass-api.de/api/interpreter`; set `OVERPASS_API_URL` and `OVERPASS_USER_AGENT` in `apps/api/.env` to override it. The API caches identical searches for five minutes and limits upstream queries to six per minute per running API instance. Route geometry is transmitted to the configured Overpass service. OpenStreetMap data may be incomplete or stale, and distances shown are straight-line estimates rather than road detours. This first milestone does not verify current business hours or guarantee that an amenity is available.
