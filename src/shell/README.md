# Page layout

**Owner:** Evan · **Status:** built

`AdvisorApp.tsx` is the whole page: the upload screen, then the three-column layout below. Signed-in people land straight on it, with their last saved audit reopened.

## Layout (after sign-in)

- **Left:** tabs. Degree audit and planning, Change of major, Transfer credit checker.
- **Middle:** the chat, on every tab.
- **Right:** past chats (signed-in users; `src/features/auth/components/PastChats.tsx`, built).

Today the left column is the degree audit panel. The tabs for change of major and transfer credit go there as those features land.

Each feature builds its own tab component and hands over its name:

| Tab | Component |
|---|---|
| Degree audit and planning | `src/features/degree-audit/components/AuditPanel.tsx` (exists) |
| Change of major | `src/features/change-major/components/ChangeMajorTab.tsx` (planned) |
| Transfer credit checker | `src/features/transfer-credit/components/TransferTab.tsx` (planned) |
| Past chats | `src/features/auth/components/PastChats.tsx` (built) |

The sketch is in the "Signed-in home screen" whiteboard linked from `docs/architecture.md`.
