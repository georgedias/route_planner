# NestJS API workspace

This is the backend workspace in the Endurance Route Planner monorepo. Run commands from the repository root:

```bash
cp apps/api/.env.example apps/api/.env
docker compose up -d postgres
npm run dev:api
```

Build and type-check with `npm run build:api` and `npm run typecheck --workspace @endurance-route-planner/api`.

The API currently provides the `/api/v1/health` database/PostGIS health check and an initial PostgreSQL schema. Authentication, account-owned route endpoints, authorization guards, and production security are not implemented. Do not expose this API publicly yet.

## Ride with GPS integration configuration

The Ride with GPS OAuth integration is import-only. Configure `RWGPS_API_KEY`, `RWGPS_CLIENT_ID`, `RWGPS_CLIENT_SECRET`, `RWGPS_REDIRECT_URI`, `RWGPS_RETURN_URL`, `RWGPS_SESSION_ENCRYPTION_KEY`, and `RWGPS_STATE_SECRET` on the API host. Generate the encryption and state secrets independently with `openssl rand -base64 32`. Keep the client secret and both generated secrets out of frontend environment variables and source control. Set `WEB_ORIGIN` to the exact frontend origin(s) and serve the API over HTTPS in production. See the repository README for the Local Mode frontend configuration.

## Rest Stop Discovery

The `POST /api/v1/rest-stops/search` endpoint searches OpenStreetMap data through the configurable Overpass API. It accepts route coordinates, a supported radius (500 m, 1 km, 2 km, or 5 km), and selected categories: convenience stores/supermarkets, fuel stations, cafés/restaurants, public toilets, and drinking-water points. The API returns mapped OSM places and their tags; the frontend calculates distance from the route and approximate position along the route.

Configure `OVERPASS_API_URLS` and `OVERPASS_USER_AGENT` in the API environment. `OVERPASS_API_URLS` is a comma-separated list tried in order; the example configuration uses `overpass-api.de` first and `overpass.kumi.systems` as a fallback. The legacy single-value `OVERPASS_API_URL` remains supported when `OVERPASS_API_URLS` is unset; when used, it is tried first and the built-in public endpoints remain available as fallbacks. The default User-Agent identifies Endurance Route Planner and links to its GitHub repository.

Transient HTTP failures (408, 429, 500, 502, 503, and 504), timeouts, connection errors, and unreadable upstream responses trigger bounded retries with exponential backoff and jitter. Each actual upstream attempt counts toward the existing limit of six requests per minute per API process, including failover attempts. Successful results, including empty result sets, are cached in API memory for five minutes. A restart clears this in-memory cache and request counter.

Route coordinates are sent to the configured Overpass service as part of the proximity query. The feature uses OpenStreetMap data, which may be incomplete or out of date; mapped opening-hours text is displayed as supplied and is not interpreted as a live open/closed status. Distance from the route is a straight-line estimate, not a road detour. Keep the required OpenStreetMap attribution visible in the application.
