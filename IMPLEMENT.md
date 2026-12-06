# IMPLEMENT

No active implementation task.

The chat transcript now shows a debounced, two-line loading placeholder while a task's persisted
history loads, so a first click on an old task (or a restore from Done) no longer renders a blank
pane that looks frozen. `useClineChatSession` exposes `isLoadingHistory`, `useStableLoading` keeps
it from flickering, and `ClineChatMessageList` renders `cline-transcript-loading.tsx` in place of an
empty transcript. `AGENTS.md` carries the invariant and `TODO.md` the shipped entry.
