# Page layout

**Owner:** Evan · **Status:** built; new layout planned

`AdvisorApp.tsx` is the whole page today: the upload screen, then the progress view beside the chat.

## Planned layout (after sign-in)

- **Left:** tabs. Degree audit and planning, Change of major, Transfer credit checker.
- **Middle:** the chat, on every tab.
- **Right:** past chats (needs sign-in, item 1).

Each feature builds its own tab component and hands over its name:

| Tab | Component |
|---|---|
| Degree audit and planning | `src/features/degree-audit/components/AuditPanel.tsx` (exists) |
| Change of major | `src/features/change-major/components/ChangeMajorTab.tsx` (planned) |
| Transfer credit checker | `src/features/transfer-credit/components/TransferTab.tsx` (planned) |
| Past chats | `src/features/auth/components/PastChats.tsx` (planned) |

The sketch is in the "Signed-in home screen" whiteboard linked from `docs/architecture.md`.
