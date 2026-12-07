# ERP — Render deployment

Baseline: 88493960ceaa25e4b8027eeea1221aeb89d569e2. Extract into the development repository root, not the isolated verification workspace. The only replaced source file is apps/api/src/main.ts. Local and VPS startup remain unchanged unless ERP_RENDER_HOSTED=true.

## Deploy

1. Review `git diff` and `git status --short`, then commit the five package files and push to your GitHub deployment branch. No secrets belong in Git.
2. In https://dashboard.render.com choose New > Blueprint, connect the repository and select the branch containing render.yaml. Select the free service. Enter WEB_ORIGIN as the HTTPS origin you intend to use (no trailing slash), RWGPS_RETURN_URL as that origin plus `/`, and RWGPS_REDIRECT_URI as that origin plus `/api/v1/integrations/ridewithgps/callback`. If the actual assigned hostname differs, update all three in the service Environment after creation. Do not enter secrets into these URL fields.
3. Render builds the Docker image from the repository root. It supplies PORT. In Environment retrieve the generated ERP_ACCESS_PASSWORD (keep private); username defaults to erp. Open the actual HTTPS service URL and authenticate. Do not use plain HTTP or share the password. This is a shared access gate, not individual accounts; browsers may cache Basic credentials. Rotate the password to revoke access. Do not expose this service as an unrestricted public app.
4. Open `/api/v1/health` in the same authenticated browser. Expect HTTP 200 and database `not_configured`. `/healthz` is deliberately public and returns only process readiness, not database status. The frontend should display HOSTED MODE. No further regression run is required for initial evaluation.

## Ride with GPS (optional)

In Render Environment add RWGPS_API_KEY, RWGPS_CLIENT_ID, RWGPS_CLIENT_SECRET, RWGPS_STATE_SECRET, RWGPS_SESSION_ENCRYPTION_KEY. Generate the last two independently using `openssl rand -base64 32` twice (or Node: `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`). Keep them stable across deploys. Register the exact HTTPS callback URL with Ride with GPS. Set WEB_ORIGIN, RWGPS_RETURN_URL and RWGPS_REDIRECT_URI to the actual service URL as described above. Production cookies are Secure, HttpOnly and SameSite=Lax. The browser's Basic credentials must remain available during OAuth return. Without these settings OAuth is unavailable; other route planning functions remain usable. Never put credentials in VITE variables.

## Optional PostgreSQL/PostGIS

No database is provisioned by the Blueprint. To enable later, create a managed Render PostgreSQL instance in the same region, connect using its administrative credentials, and enable PostGIS (`CREATE EXTENSION IF NOT EXISTS postgis;`). Create a separate login role with a strong URL-safe password, no superuser/createdb/createrole privileges, grant CONNECT on the selected database, USAGE on public and SELECT on public.spatial_ref_sys. Revoke public CREATE on the public schema and public database access where appropriate for a dedicated database. Use the restricted role's internal connection URL in DATABASE_URL, with DATABASE_SSL=false only on the private Render network. Do not use an external connection URL with the existing application TLS configuration (certificate validation is disabled when DATABASE_SSL=true). Restrict external database access in the dashboard. Redeploy and check authenticated `/api/v1/health` for connected/postgis true. Remove DATABASE_URL to disable database use. Database storage does not synchronize browser routes.

## Operations

Render handles HTTPS and deployment logs. Push approved changes to the connected branch for deployment, or use Manual Deploy. Free instances can sleep and cold starts may be slow; upgrade if needed. Export local routes before switching origin; browser storage is separate per origin. The VPS package is independent and does not set ERP_RENDER_HOSTED. No package manifest or lockfile changes are needed. Docker image tags are mutable; actual Linux build and OAuth callback behavior must be confirmed on Render. The deployment does not claim a complete public security audit.
