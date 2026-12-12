# bae6-chat — plan
Baseline: 2026-12-12 | Status: proposed

## Goal
A lightweight, modern TypeScript chatbot that uses the bae6 suite the way a real organization would: sign-in through the organization's IdP, `bae6-authn` sessions and token exchange, `bae6-authz` decisions on every model, tool, document and agent, plus `bae6-ai` and `bae6-context` for models, retrieval, MCP and agents.

It has two outputs:
1. **Reusable packages.** Any organization can adopt them, and they are publishable to npm.
2. **Larkspur Institute.** A mock organization that proves the packages and bae6 under realistic access rules.

## Principles
- Framework-free. The UI is Web Components, and the server is a `(Request) => Promise<Response>` handler that runs on `node:http`, or anywhere fetch handlers run.
- Few dependencies. Runtime dependencies are limited to the bae6 SDKs. Dev dependencies are TypeScript, Biome and a DOM for tests. Node 24 runs TypeScript directly, so there is no bundler.
- Fail closed. Every model, tool, retrieval, skill and agent call is authorized for the signed-in principal. An authz outage is an error, never an allow.
- Everything is bounded: message count and size, tool-loop steps, tool output size, stream duration, upload size and stored conversations.
- bae6 is the system of record for identity and access. bae6-chat stores conversations only.

## Packages
| Package | Responsibility |
|---|---|
| `@bae6-chat/protocol` | Wire types and validators for the chat event stream (SSE): text deltas, tool calls and results, citations, skill and agent events, errors. Zero dependencies. |
| `@bae6-chat/server` | A fetch handler built from parts: authn session and per-audience token exchange, conversation store (`node:sqlite` default, interface for others), orchestrator with a bounded tool loop, and tool sources (MCP, retrieval, data, agents, skills). |
| `@bae6-chat/elements` | Custom elements: `<bae6-chat>`, `<bae6-messages>`, `<bae6-composer>`, `<bae6-tool-call>`, `<bae6-citations>`, `<bae6-skill-picker>`, `<bae6-agent-run>`. A safe markdown subset rendered to DOM nodes, never `innerHTML`. Themed with CSS custom properties and `::part`. Accessible by keyboard and screen reader. |
| `apps/chat` | The reference app that composes the packages. It is Larkspur's chat deployment. |

## Identity
- **Keycloak (default).** It runs in podman, and its realm is generated from `org/larkspur/org.json`. Groups mirror the org tree. It uses authn's generic `oidc` connection with `groupClaim: groups`, so anyone can reproduce it offline.
- **Okta (optional profile).** A free Integrator tenant, provisioned from the same `org.json` by a script that uses the Okta API. It exercises authn's Okta adapter and feeds bae6 epic E's live tests.
- Flow: browser → bae6-chat → authn `/auth/login/{provider}` → IdP. authn sets the session cookie. The chat server exchanges the session for audience-bound tokens: `bae6-ai`, the context services and `agent-worker`.

## Larkspur Institute (mock organization)
Tenant `larkspur`. The org-unit tree:
- Administration: Human Resources, Finance, Legal & Compliance, Information Technology
- School of Engineering: Computer Science, Materials Science
- School of Health Sciences: Epidemiology, Clinical Research Center
- Research Centers: Climate Modeling, Applied AI
- Library & Archives

Access rules it exercises:
- Each unit has a delegated admin with ceilings set by its parent. IT holds root admin.
- Guardrails:
  - Clinical Research may use only the approved private model and no external MCP servers.
  - Legal may not use agents.
  - Students may not see HR, Finance or Legal content.
- Content:
  - a document corpus per unit in embed-api collections: policies, handbooks, grant guides
  - datasets in data-api: budgets, enrollment, synthetic study data
  - mock MCP servers: staff directory, IT helpdesk, room booking
  - skills such as "Summarize a policy", "Draft a grant budget", "Triage an IT ticket"
  - agents such as `grant-assistant` and `helpdesk-agent`
- About 15 personas, with one Keycloak user each, including:
  - unit admins and staff
  - a professor, a grad student and an undergrad
  - a clinical coordinator
  - an external contractor
  - a deprovisioned user
- An e2e matrix asserts what each persona can and cannot do.

## Skills
A skill is a directory holding `SKILL.md`: frontmatter for name, description and allowed tools, plus instructions and optional resource files. Skills register as bae6-authz resources, so a skill can only narrow the tools it is given, never widen them. Using a skill needs `skill:use`, and each tool it calls is still checked with `tool:invoke`. The resource type needs an upstream decision (U3).

## Agents
Long or multi-step work runs in `agent-worker` under a task-scoped authn delegation (ADR-0022). The chat creates the delegation, starts the run, shows its progress and can cancel it. Tools are checked on each call. Delegations never amplify the user's access.

## Upstream dependencies (basics-only/bae6)
| Id | Need | Blocks |
|---|---|---|
| [U1](https://github.com/basics-only/bae6/issues/147) | AI gateway: OpenAI-compatible `tools`/`tool_calls` on `/v1/chat/completions`, streamed and non-streamed, across Bedrock, Vertex and mock | E3, E4 |
| [U2](https://github.com/basics-only/bae6/issues/148) | agent-worker: a tool catalog sourced from mcp-registry, runs under a delegation, `tool:invoke` checked per call | E4 |
| [U3](https://github.com/basics-only/bae6/issues/149) | authz: a `skill` resource type with `skill:use` (or a decision to model skills as `prompt`) | E4 skills authz |
| [U4](https://github.com/basics-only/bae6/issues/150) | Publish `@bae6/authn` and `@bae6/authz` SDKs (npm or GitHub Packages) so external apps can install them | E5 publishing; until then E2 links a local bae6 checkout |

The `epic/identity-foundation` branch is not on `dev` yet. bae6-chat targets it until it merges.

## Epics
Each epic is a GitHub milestone with an `epic` issue. Feature branches go into `epic/*`, epics go into `dev`, and `dev` goes into `main`.

- **E0** (#5) **Foundation.** pnpm workspace, TS and Biome config, `node --test`, CI, ADRs for this plan's decisions, and the wire protocol spec.
- **E1** (#13) **Larkspur.** `org.json`, Keycloak realm generation, the bae6 seed (units, admins, ceilings, guardrails, principals, resources, grants), corpus and datasets, mock MCP servers, the dev stack (`make up` against a bae6 checkout), and the optional Okta profile.
- **E2** (#21) **Chat core.** The protocol package, server sessions and token exchange, streamed chat through the gateway, the conversation store, elements MVP, the reference app, and a sign-in-and-chat e2e test per persona.
- **E3** (#28) **Tools: retrieval and MCP.** A bounded tool-loop orchestrator, retrieval with citations, data-api queries, MCP tools through the registry and gateway, a tool-call UI with approval for side-effecting tools.
- **E4** (#35) **Skills and agents.** Skill format and loader, skill authz, the skill picker, agent runs under delegation, and the agent-run UI.
- **E5** (#42) **Adoption.** npm publishing, theming, an accessibility audit, embedding examples (plain HTML, React), a security review (CSP, CSRF, XSS in markdown), load and limits, and the persona e2e matrix gate.

## Order
E0 → E1 and E2 in parallel → E3 (needs U1) → E4 (needs U1–U3) → E5 (needs U4).

## Definition of done
- Every Larkspur persona signs in through Keycloak (and Okta, when that profile is on), and can do exactly what the e2e matrix allows.
- Every denied action shows the user a clear reason and is recorded in the bae6 audit.
- The three packages install from npm, with no framework dependency, and embed in a plain HTML page and in a React app.
- No unbounded input, loop, stream or storage.
