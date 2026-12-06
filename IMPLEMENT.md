# IMPLEMENT

No active implementation task.

<<<<<<< HEAD
The chat transcript now shows a debounced, two-line loading placeholder while a task's persisted
history loads, so a first click on an old task (or a restore from Done) no longer renders a blank
pane that looks frozen. `useClineChatSession` exposes `isLoadingHistory`, `useStableLoading` keeps
it from flickering, and `ClineChatMessageList` renders `cline-transcript-loading.tsx` in place of an
empty transcript. `AGENTS.md` carries the invariant and `TODO.md` the shipped entry.
=======
The composer now keeps unsent drafts and the live transcript across a reconnect: a WebSocket blip no
longer unmounts the whole app (a "Reconnecting…" banner covers a short grace window), the draft is
persisted per task in `localStorage`, the live chat buffer is no longer wiped on a same-workspace
reconnect, and a send no longer replaces the transcript from history. See `TODO.md` ("Shipped — the
composer keeps your draft …") and `AGENTS.md`.
>>>>>>> 95e7f542 ([FEAT] keep the composer draft and live transcript across a reconnect)
