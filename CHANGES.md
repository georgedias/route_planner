# Ride with GPS Import-Only Integration

- Activated the existing Ride with GPS navigation and Import / Load Route controls.
- Added an account connection screen with OAuth redirect to Ride with GPS; no Ride with GPS password is collected by the planner.
- Added NestJS OAuth callback, state validation, encrypted HttpOnly session cookie, token revocation, route listing/search/pagination, and route-detail endpoints.
- Kept the Ride with GPS client secret, API key, access token, encryption key, and state secret on the API side.
- Added import-only route conversion using full-resolution track points, elevation values, and named points of interest. The imported route uses the existing GPX import pipeline and is persisted by Local Mode browser storage.
- No Ride with GPS route create, update, delete, upload, or synchronization endpoint is implemented.
- Added secure API environment configuration and deployment documentation.
- Preserved Settings Layout Update v4: 560px maximum panel width and vertically aligned distance/speed controls.

## Configuration required before live use

Create a Ride with GPS API client and configure `RWGPS_API_KEY`, `RWGPS_CLIENT_ID`, `RWGPS_CLIENT_SECRET`, `RWGPS_REDIRECT_URI`, `RWGPS_RETURN_URL`, `RWGPS_SESSION_ENCRYPTION_KEY`, and `RWGPS_STATE_SECRET` on the secure API host. Set `WEB_ORIGIN` to the exact frontend origin. The frontend build must use `VITE_API_BASE_URL` pointing to that HTTPS API. See `README.md` and `apps/api/.env.example`.

## Verification

- ZIP contents and source changes are prepared.
- TypeScript source syntax was checked using the TypeScript transpiler.
- Full `npm run typecheck`, production build, browser OAuth flow, and live Ride with GPS account tests were not run: the archived Windows `node_modules` shims were not executable in this Linux environment, and dependency reinstall did not complete.
