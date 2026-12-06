# IMPLEMENT

No active implementation task.

The "restored task cannot be continued" fix (cold-start a persisted Cline session when a send finds
no live session, plus wait out an in-flight start) is shipped and validated. See `TODO.md`
("Shipped — a restored task can be continued after a runtime restart") and the `AGENTS.md`
invariant.
