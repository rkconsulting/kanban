export interface SendTerminalInputOptions {
	appendNewline?: boolean;
	mode?: "type" | "paste";
	preferTerminal?: boolean;
	/** Marks Kanban-authored input (auto-continue nudges) so the transcript shows an event. */
	origin?: "user" | "auto_continue";
}
