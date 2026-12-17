# Changelog

## 2026-12-17 — Root lockfile committed and JavaScript workspace checks

- Generated and committed the root `package-lock.json` so teammates can use `npm ci` for reproducible JavaScript workspace installs.
- Mann verified Node.js `26.14.0`, npm `11.21.3` and a successful `npm ci` on Windows.
- `npm run typecheck` passed for the web and API workspaces; `npm run build` passed for the Vite frontend and Hono API.
- Approved the `esbuild@0.28.2` install script through the root npm `allowScripts` configuration.
- Local service startup/health smoke tests, Python optimizer setup, clean-clone verification and all AWS integrations remain pending.

## 2026-12-17 — Implementation baseline and runnable local workspace

- Marked C0 product/architecture/contract baseline complete and C1 implementation active.
- Froze Node/npm, React/Vite/TypeScript, Hono, Python/FastAPI/Mangum and local workspace tooling.
- Updated Project Brief and Data Model examples to match the committed JSON Schema Draft 2020-12 contracts.
- Froze venue coordinate convention and documented it across frontend, 3D and optimizer workstreams.
- Added root npm workspaces, local React/Vite shell, Hono API health route, FastAPI optimizer health route and VS Code workspace.
- Added local setup instructions; the root lockfile was subsequently generated and committed (see the follow-up entry above).
- No product workflows or AWS integrations are claimed as implemented or verified.
