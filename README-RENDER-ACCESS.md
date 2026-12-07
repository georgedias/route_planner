# ERP Render access mode

Replace the two files in the repository root using the paths in this archive. Commit and push to the branch connected to Render. In the Render Environment page set ERP_ACCESS_MODE=public and save and deploy. Ensure the new commit is deployed; an environment-only restart of the old image will not work. Keep ERP_RENDER_HOSTED=true. To restore authentication set ERP_ACCESS_MODE=private and ensure ERP_ACCESS_USER and ERP_ACCESS_PASSWORD (at least 24 characters) are configured. Missing mode defaults to private. The Blueprint defaults to public for this requested deployment; if using private mode persist that choice in render.yaml as well to avoid Blueprint reconciliation.

Public mode exposes the frontend and API, including rest-stop discovery, to anonymous callers. Ride with GPS account access still requires its existing OAuth session. No new rate limiting or abuse protection is implemented. Browser route storage remains local to each browser origin. No secrets are included. Existing local and VPS behavior is unchanged when ERP_RENDER_HOSTED is not true.

Source-level change only; no live build or deployment was performed. Confirm the homepage opens in a private browser window and /api/v1/health responds.
