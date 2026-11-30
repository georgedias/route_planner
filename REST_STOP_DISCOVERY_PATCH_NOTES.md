# Rest Stop Discovery v1 patch

## Files changed

- `apps/web/src/App.vue`
  - Activates the Rest Stop Discovery panel.
  - Adds radius/category selection, search progress/errors, results, and explicit Add as Rest Stop action.
  - Adds color-coded candidate markers to the existing MapLibre map.
  - Calculates straight-line distance from the route and approximate distance along the route using the existing Turf dependency.
  - Clears stale discovery results when a different route is imported.
  - Prevents clicking a discovery marker from also adding a split.
- `apps/api/src/app.module.ts`
  - Registers the Rest Stop Discovery API module.
- `apps/api/src/rest-stop-discovery/`
  - Adds `POST /api/v1/rest-stops/search`.
  - Queries OpenStreetMap through Overpass, validates inputs, samples long route geometry, caches identical searches for five minutes, and limits upstream queries to six per minute per API process.
- `apps/api/.env.example`
  - Documents the configurable Overpass endpoint and User-Agent.
- `apps/api/README.md` and `README.md`
  - Document the feature, privacy behavior, limitations, and configuration.

## Apply

1. Stop the frontend and API development servers.
2. Extract this ZIP into the project root (for example, `E:\route_planner`) and allow the listed files to be overwritten.
3. Do not overwrite or replace your existing `apps/api/.env`. The feature uses the default Overpass endpoint unless you choose to add `OVERPASS_API_URL` and `OVERPASS_USER_AGENT` to that file.
4. Restart the API with `npm run dev:api` and the frontend with `npm run dev`.
5. Import a route, then use **Rest stop discovery** in the right-hand panel.

No new npm dependencies or database migrations are required.

## Search behavior and limitations

- Search radii: 500 m, 1 km, 2 km, and 5 km.
- Categories: convenience stores/supermarkets, gas stations, cafés/restaurants, public restrooms, and drinking-water points.
- Results are shown as colored map markers and a list.
- The user must explicitly add a result. This creates a Rest Stop checkpoint at the nearest position along the route and retains the discovered place's coordinates; the route geometry itself is not modified.
- The displayed distance from the route is straight-line distance. It is not a road detour or a route recalculation.
- OSM data may be missing or stale. Opening-hours text is displayed as mapped and is not treated as live business status.
- Route coordinates are sent to the configured Overpass service for the proximity search.
- The public Overpass endpoint is shared infrastructure. The API cache and query limit are intentionally conservative. The API endpoint does not yet have user authentication; do not expose the API publicly until the project's authentication and production security work is complete.

## Verification performed

- Frontend Vue/TypeScript type-check passed.
- API TypeScript type-check passed.
- NestJS API build passed.
- Overpass query construction was exercised with sample route coordinates and all five categories.
- Vite production build could not be completed in this Linux environment because the uploaded Windows `node_modules` does not include the Linux Rollup native package (`@rollup/rollup-linux-x64-gnu`). This is an environment dependency limitation; run `npm install` on the Windows development machine before building there if needed.
- No live Overpass search was run as part of this patch verification.
