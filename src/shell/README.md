# Page layout

**Owner:** Evan · **Status:** built

`AdvisorApp.tsx` is the whole page: the upload screen, then the layout below. Signed-in people land straight on it, with their last saved audit reopened.

## Layout (after sign-in)

- **Far left: the Tools menu** (`MethodMenu.tsx`). Degree audit, Transfer credit and Class openings work; Change of major is listed as "Coming soon". Class openings gets a wider tool column because its weekly grid needs the room.
- **Left: the panel for the chosen tool.**
- **Middle:** the chat, the same on every tool.
- **Right:** past chats (signed-in users).

On a phone the Tools menu becomes a row of buttons you can swipe, above the panel.

## Adding a tool

1. In `MethodMenu.tsx`, set `ready: true` on its entry (change its hint from "Coming soon").
2. In `AdvisorApp.tsx`, render its component where the left panel checks `method === 'transfer'`.

| Tool | Component |
|---|---|
| Degree audit | `src/features/degree-audit/components/AuditPanel.tsx` (built) |
| Transfer credit | `src/features/transfer-credit/components/TransferTab.tsx` (built) |
| Change of major | `src/features/change-major/components/ChangeMajorTab.tsx` (planned) |
| Class openings | `src/features/class-openings/components/ClassOpeningsTab.tsx` |
| Past chats | `src/features/auth/components/PastChats.tsx` (built) |

The sketch is in the "Signed-in home screen" whiteboard linked from `docs/architecture.md`.
