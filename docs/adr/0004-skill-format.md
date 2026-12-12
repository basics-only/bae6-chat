# 0004 Skill format and how skills narrow tools

Status: accepted

## Decision
A skill is a directory holding `SKILL.md`: frontmatter for name, description and allowed tools, then instructions, plus optional resource files. Skills register as bae6-authz resources. Using a skill needs `skill:use`.

## Why
The format is plain files that adopters can author and review. Registering skills as resources puts them under the same grants and audit as every other action.

## Consequences
- A skill's allowed tools are an intersection with the principal's access: each tool call is still checked with `tool:invoke`, so a skill can narrow tools but never widen them.
- The `skill` resource type needs an upstream decision (U3, basics-only/bae6#149): a new type, or modeling skills as `prompt`.
