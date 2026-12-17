# ERP frontend workspace

**Maintenance candidate: 1.0.1 — Security hardening.** Production remains v1.0.0 until the candidate passes verification and deployment acceptance.


Vue 3, TypeScript, Vite, Pinia and MapLibre GL frontend for Endurance Route Planner. See the [repository README](../../README.md) for installation, API startup and deployment status.

## Run and build

Run from the repository root:

```sh
npm install
npm run dev
```

Default local mode runs at `http://localhost:5173` without an API or database for core planning. API-backed integrations require a running API. Hosted development uses `npm run dev:hosted` with `npm run dev:api` in a separate terminal.

Set `VITE_APP_MODE` and `VITE_API_BASE_URL` in the appropriate frontend environment file (`.env.development.local` or `.env.hosted.local`). The development proxy forwards `/api/v1` to `http://localhost:3000` by default; `VITE_API_PROXY_TARGET` can override the proxy target. Vite embeds frontend configuration at build time. Never place secrets in `VITE_*` variables.

```sh
npm run typecheck --workspace @endurance-route-planner/web
npm run build:web
npm run preview --workspace=apps/web
```

For the Windows hosted production smoke test, use `scripts\build-local-production.cmd`, then start `scripts\start-local-production-api.cmd` and `scripts\start-local-production-web.cmd` in separate terminals. The frontend preview is at `http://localhost:4173` and uses the API at `http://localhost:3000/api/v1`.

## Planning and persistence

Import GPX or TCX routes, retain original waypoint names, and plan in miles or kilometres. Target distance is editable independently of geometry. The Pinia route store (`src/stores/routeStore.ts`) performs route scheduling using canonical kilometres and km/h; shared types are in `packages/shared/src/route.ts`. Overall and per-segment speed modes are supported. GPX export preserves planner metadata for round-trip restoration. Browser persistence uses IndexedDB with localStorage fallback and is scoped to the browser profile and origin.

## Guest and connected workspaces

The profile menu shows Guest or the authenticated Ride with GPS display name. Connect using your own provider login; developer credentials are shared server-side. Existing guest routes retain their original storage keys. Each connected account has a separate active route and My Routes library keyed by its authenticated numeric account ID. Connect/disconnect saves the current workspace and reloads the page to select the appropriate workspace. Copy guest routes explicitly from the profile menu; the guest active route and saved library are copied as new saved entries, and repeated copying may create duplicates. Disconnect does not delete local routes.

At startup ERP attempts to resolve account identity before restoring the workspace. If identity lookup fails, it loads Guest and displays a warning; reload to retry. Open tabs retain their original workspace until reload. Settings remain browser-wide. Storage is scoped to origin and browser profile, is not encrypted by ERP, and is not a security boundary. Use separate browser profiles on shared computers; export important routes before clearing site data. No cross-device synchronization or server route storage is implemented. The profile menu includes a privacy notice explaining cookies, browser storage and upstream map/discovery requests.

## Checkpoint editor

| Entry method | Default name | Type editable | Initial distance |
|---|---|---|---|
| Add Split | Split | No | Empty |
| Rest Stop | Rest Stop | No | Empty |
| Aid Station | Aid Station | No | Empty |
| Click route | Split | Yes | Calculated |
| Discovered rest stop | Place name | No | Calculated |

The editor accepts a name, distance, preceding-segment speed and stop duration. Split defaults to zero minutes and Rest Stop/Aid Station to 15 minutes. Map-created checkpoints may change type, excluding Finish; default names and durations follow type changes while customized values, distance and speed are retained. Existing checkpoints can be edited. Off-route clicks do not add checkpoints.

Proximity conflicts offer Cancel, Edit Location and Replace Existing Checkpoint. Replacement retains the existing ID and count, protects Finish and is blocked for multiple conflicts. No route geometry is changed. Validation errors are local to the editor and clear on closing. Segment speed is applied in per-segment mode; stop duration is added after arrival.

## Map implementation notes

`src/App.vue` manages the map and checkpoint editor. MapLibre GL uses an explicit Vite worker URL (`maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url`) and `maplibregl.setWorkerUrl` to support production rendering. Preserve `attributionControl: {}` and visible OpenStreetMap attribution. Route/checkpoint GeoJSON and DOM checkpoint labels are refreshed as route state changes. Opening/importing a route fits the map. Do not replace original imported waypoint names with generic labels.

## Regression checks

- Import GPX and TCX; verify geometry, waypoint names, target distance and map fitting.
- Verify miles/kilometres, speed modes, arrival/departure and stop calculations.
- Create checkpoints from sidebar and map; verify type permissions, default and custom values.
- Verify proximity warnings, replacement, Finish protection and cancel behavior.
- Verify validation errors disappear on closing the editor.
- Verify browser persistence, GPX round-trip and Austin demo rendering.
- Run development and local production hosted smoke tests.

The checkpoint refinement passed all 25 user-reported acceptance tests on December 3, 2026, including both hosted local modes. The broader regression checklist above is guidance for future changes, not a claim that every import or integration scenario was retested in that revision. Public Render access, map rendering and duration formatting were reported working before the multi-user update. Connected identity, guest/account restoration and independent accounts passed user-reported production acceptance on December 7, 2026. Hosted Overpass and optional rerouting are not independently confirmed.

The profile avatar uses display-name initials. The Copy Guest Routes action opens an application-themed confirmation modal; cancelling does not copy routes.

## v1.1.0 enhancements

- ERP-ENH-007: Select the application branding to open About; the footer displays the version. About provides build date, revision, operating mode and project links; close with the close button or Escape.
- ERP-ENH-008: Miles use feet for elevation; kilometers use meters. Elevation statistics and interactive profile labels update immediately without changing canonical meter data or route geometry. Gradient remains a percentage.
- ERP-ENH-009: Ride with GPS supports 10, 25, 50 or 100 routes per page (default 25), saved preference, search and Source/Visibility filters. Changing filters or page size resets pagination. Refresh retrieves a fresh library; eligible requests reuse bounded snapshots.
- ERP-PERF-001: Separate framework and mapping bundles and defer Help and About loading.

[Stable release v1.1.0](https://github.com/georgedias/route_planner/releases/tag/v1.1.0)
