# ScriptLaunch

ScriptLaunch generates and deploys private Google Apps Script web apps from a project description and reference files.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/script-launcher run test:approval` — repeatable Chromium approval-flow regressions against the managed frontend at `http://localhost:80` (start `artifacts/script-launcher: web` first). Google Identity Services and every API call are mocked; no real Google deployment or generation occurs. Uses system `chromium` on Replit; elsewhere run `pnpm --filter @workspace/script-launcher exec playwright install chromium` or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Failure traces/screenshots go to ignored `generated-artifacts/approval-tests`.
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required generator configuration: `GOOGLE_OAUTH_CLIENT_ID` — a Google OAuth web-application client ID (public configuration, not a client secret).
- Claude uses Replit AI Integrations; its managed environment variables are provisioned automatically.

## Google setup

1. Create a Google Cloud project and enable the Apps Script API and Drive API.
2. Configure its OAuth consent screen. While the consent app is in Testing, add the intended Google accounts as test users.
3. Create an OAuth client with application type **Web application**. Add the app's exact preview origin and, after publishing, its published origin to **Authorized JavaScript origins**. This app uses Google Identity Services' token popup flow; no redirect URI or client secret is used.
4. Set `GOOGLE_OAUTH_CLIENT_ID` to that client ID, then restart the API server.
5. Each user must enable Google Apps Script API access at https://script.google.com/home/usersettings and authorize the requested project, deployment, and Drive scopes in the app.

Generated apps default to owner-only access and execute as the accessing user. Review generated source and adjust sharing deliberately in the Apps Script editor. Uploaded files are parsed in memory and are not retained; their extracted contents are sent to Claude.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

_Populate as you build — non-obvious choices a reader couldn't infer from the code (3-5 bullets)._

## Product

The single-page generator accepts PDF, Excel, CSV, TXT, and DOCX references. Generation returns complete Claude-generated sources, the owner-only manifest, and a heuristic service-capability summary without writing to Google. Inspecting source is optional, but explicit approval is required before creating the Google project and deploying the exact reviewed files. Signed reviews expire after 30 minutes and become invalid on server restart; sources and OAuth tokens are never persisted. A review can be submitted for deployment only once, including partial failures, to prevent duplicate projects on retry. Google authorization can be refreshed for the same account where Google provides a stable account identifier. No successful deployment is simulated when Google configuration is missing.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
