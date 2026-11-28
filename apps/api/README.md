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
