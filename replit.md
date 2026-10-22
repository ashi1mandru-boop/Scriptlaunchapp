# ScriptLaunch

ScriptLaunch generates and deploys private Google Apps Script web apps from a project description and reference files.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (managed `PORT`)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/script-launcher run test:approval` — repeatable Chromium approval-flow regressions against the managed frontend at `http://localhost:80` (start `artifacts/script-launcher: web` first). Google Identity Services and every API call are mocked; no real Google deployment or generation occurs. Uses system `chromium` on Replit; elsewhere run `pnpm --filter @workspace/script-launcher exec playwright install chromium` or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Failure traces/screenshots go to ignored `generated-artifacts/approval-tests`.
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- Required generator configuration: `GOOGLE_OAUTH_CLIENT_ID` — a Google OAuth web-application client ID (public configuration, not a client secret).
- Saved projects require the server-side `MONGODB_URI` secret for the user's Atlas cluster; project/version collections live in the `scriptlaunch` database. TLS verification stays enabled. Do not log connection strings or replace Atlas with the scaffold PostgreSQL database.
- `SCRIPTLAUNCH_PUBLIC_URL` is the public HTTPS launcher URL used by generated “Manage Project” links. Obtain it from deployment information rather than inferring it from development domains.
- Project generation uses the direct Gemini API with the server-only `GEMINI_API_KEY` secret, not Replit AI Integrations.

## Google setup

1. Create a Google Cloud project and enable the Apps Script API and Drive API.
2. Configure its OAuth consent screen. While the consent app is in Testing, add the intended Google accounts as test users.
3. Create an OAuth client with application type **Web application**. Add the app's exact preview origin and, after publishing, its published origin to **Authorized JavaScript origins**. This app uses Google Identity Services' token popup flow; no redirect URI or client secret is used.
4. Set `GOOGLE_OAUTH_CLIENT_ID` to that client ID, then restart the API server.
5. Each user must enable Google Apps Script API access at https://script.google.com/home/usersettings and authorize the requested project, deployment, and Drive scopes in the app.

Generated apps default to owner-only access and execute as the accessing user. Review generated source and adjust sharing deliberately in the Apps Script editor. Uploaded files are parsed in memory and are not retained; their extracted contents are sent to Gemini.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- Project storage: user-managed MongoDB Atlas using the official Node.js driver. Scaffold PostgreSQL/Drizzle packages are not used for saved project versions.
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (ESM bundle)

## Where things live

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

_Populate as you build — non-obvious choices a reader couldn't infer from the code (3-5 bullets)._

## Product

The split-screen workspace accepts PDF, Excel, CSV, TXT, and DOCX references on the left, with project selection, immutable version history and read-only database-fetched source. The right shows a sandboxed HTML preview of the current saved version or generated draft. It does not execute Apps Script server code, make Google calls or fabricate successful server responses.

Generation returns complete Gemini-generated sources, the owner-only manifest, and a heuristic service-capability summary without writing to Google. With Atlas configured, it saves the exact bundle, including the screenshot guide, before returning a signed review. Updates use a selected previous version as context, preserve earlier versions and reject conflicting project-head changes. An embedded “Manage Project” link returns to the correct launcher project. Previously generated apps are not automatically imported from Google.

Inspecting source is optional, but explicit approval is required before Google receives the exact reviewed files. Signed reviews expire after 30 minutes and become invalid on server restart; saved sources persist in Atlas, while Google OAuth tokens and review approvals remain memory-only. After a reload, reconnect and open a fresh review of a saved version without generating it again. Changing authorization clears cached source and consent.

Each version can be submitted for deployment only once, including partial failures. A project-wide database lock prevents overlapping deployments. Later versions update the existing Google project and deployment to retain its app URL. If Google succeeds but metadata cannot be saved, show the returned warning and keep the links; never silently retry. A process crash during deployment can leave a pending lock: inspect Google and Atlas state before manual recovery, rather than automatically unlocking and repeating a potentially successful write. No successful persistence or deployment is simulated when storage or Google configuration fails.

## User preferences

“Do what has been asked; nothing more, nothing less.”

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
