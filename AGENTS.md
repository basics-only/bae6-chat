# bae6-chat coding agent operating guide

Implement `docs/plans/00-PLAN.md`. No scope expansion without an ADR in `docs/adr/`.

## Git
- Branches: `main` ← `dev` ← `epic/*` ← `feature/*`. Epics are GitHub milestones with an `epic` issue.
- PR features into epics, epics into dev, dev into main.

## Hard constraints
- Packages are framework-free: Web Components for UI, a fetch `(Request) => Promise<Response>` handler for the server.
- Runtime dependencies are limited to bae6 SDKs. Justify any other dependency in the PR.
- Every model, tool, document, skill and agent call is authorized through bae6-authz for the signed-in principal. Fail closed.
- No unbounded input, loop, retry, stream, file size or storage.
- Never render model or tool output with `innerHTML`.
- No placeholder security checks.
- Readable code over comments. Avoid long markdown docs unless asked.

## TypeScript
- pnpm workspace, Node 24 (native type stripping), `node --test`, Biome, `tsc --noEmit`.
- Use podman. Keep compose files podman-compatible.
