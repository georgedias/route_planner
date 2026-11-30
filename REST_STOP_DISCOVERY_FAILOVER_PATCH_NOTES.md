# Rest Stop Discovery Overpass Failover Patch

## Files included

- `apps/api/src/rest-stop-discovery/rest-stop-discovery.service.ts`
  - Supports an ordered list of Overpass endpoints.
  - Prefers `OVERPASS_API_URLS` (comma-separated).
  - Retains backward compatibility with `OVERPASS_API_URL`; when used, that endpoint is tried first, followed by the built-in public endpoints.
  - Uses the repository-identifying User-Agent by default.
  - Fails over and retries transient HTTP failures (408, 429, 500, 502, 503, 504), timeouts, connection failures, and unreadable upstream responses.
  - Uses bounded retries with exponential backoff and jitter.
  - Counts every actual upstream attempt against the existing limit of six requests per minute per API process.
  - Logs endpoint, status/failure reason, and elapsed time; response-body diagnostics are truncated to 300 characters.
  - Preserves the API request/response contract, five-minute cache, 100-entry cache limit, category classification, route sampling, and result deduplication.
- `apps/api/.env.example`
  - Documents `OVERPASS_API_URLS` and the repository User-Agent.
  - Documents the legacy `OVERPASS_API_URL` compatibility setting.
- `apps/api/README.md`
  - Documents failover, retries, caching, and upstream request accounting.

## Apply

1. Stop the NestJS API development server.
2. Extract this ZIP into the repository root (for example, `E:\route_planner`) and allow the three listed files to be overwritten.
3. Do not overwrite your actual `apps/api/.env` file.
4. Update the existing `OVERPASS_USER_AGENT` in `apps/api/.env` to:

   `EnduranceRoutePlanner/0.2 (+https://github.com/georgedias/route_planner)`

5. Optionally replace the legacy `OVERPASS_API_URL` setting in `apps/api/.env` with:

   `OVERPASS_API_URLS=https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter`

   If you leave `OVERPASS_API_URL` unchanged, it remains supported and the built-in endpoints are appended as fallbacks. If `OVERPASS_API_URLS` is present, it takes precedence.
6. Restart the API with `npm run dev:api`.

No frontend changes, database migrations, or new npm dependencies are required.

## Verification performed for this patch

- API TypeScript type-check passed: `npm run typecheck --workspace @endurance-route-planner/api`.
- NestJS API build passed using the Nest CLI JavaScript entry point.
- A runtime test simulated a primary-endpoint HTTP 502 followed by fallback success; it verified the configured User-Agent and confirmed that a successful empty result is cached.
- No live public Overpass availability guarantee is implied; public instances may still be intermittently unavailable.
