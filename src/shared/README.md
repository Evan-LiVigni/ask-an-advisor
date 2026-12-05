# Shared code

Used by every feature. Because everyone depends on it, change it only in a pull request the whole team can see.

**Shared code never imports from `src/features/` or `src/shell/`.** If you need that, the code belongs in a feature instead.

| Folder or file | What it holds |
|---|---|
| `types/` | The audit and chat data shapes |
| `academic/` | Course codes, term codes and SELECT FROM patterns |
| `catalog/` | Course catalog data and prerequisite logic |
| `policy/nu-curriculum.ts` | Catalog-checked Northeastern rules, with citations |
| `llm/` | Connection to the AI model: Ollama or Claude |
| `server/` | Settings from `.env.local` and HTTP helpers |
| `tools/` | The `AdvisorTool` contract every feature's tools follow |
| `client/api.ts` | Browser-side calls to the API routes |
| `escalations.ts` | The situations that need a person, and the flags tools raise |
| `format.ts`, `timeline.ts`, `student-context.ts` | Small helpers |
