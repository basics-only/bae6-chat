# 0003 Conversation storage on node:sqlite behind an interface

Status: accepted

## Decision
`@bae6-chat/server` defines a conversation store interface and ships a `node:sqlite` implementation as the default.

## Why
bae6 is the system of record for identity and access, so chat stores conversations only. `node:sqlite` needs no dependency. The interface lets adopters bring their own database.

## Consequences
- Stored conversations, message count and message size are bounded.
- Every read and write is scoped to the signed-in principal.
- The default store is single-node; multi-replica deployments supply their own implementation.
