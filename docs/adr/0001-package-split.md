# 0001 Package split, framework-free UI and server

Status: accepted

## Decision
Ship three packages: `@bae6-chat/protocol` (wire types, no dependencies), `@bae6-chat/server` (a `(Request) => Promise<Response>` handler) and `@bae6-chat/elements` (Web Components). `apps/chat` composes them.

## Why
Any organization must be able to adopt the packages without adopting a framework. Fetch handlers run on `node:http` and on any fetch-handler runtime. Web Components embed in plain HTML and in React.

## Consequences
- Runtime dependencies are limited to bae6 SDKs.
- Server and elements share only `@bae6-chat/protocol`.
- No bundler: Node 24 runs TypeScript directly.
