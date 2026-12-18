// What a `time_tracking_report` call means for the turn that made it.
//
// The tool declares `lifecycle.completesRun`: a report the agent wrote *is* the end of the turn.
// `completesRun` is a property of the tool, not of the call, so a failed write would otherwise end
// the run too. The shared task-tool hook (`task-tool-hooks.ts`) flips that payload into an error
// result, which is the only signal the agent loop uses to keep going.
//
// The run's output text on a completing tool is the tool's own JSON. The event adapter must
// recognise it so it is not written to the transcript as assistant prose — that is what
// `readTimeTrackingReportCompletion` is for.

function readPayload(text: string): Record<string, unknown> | null {
	const trimmed = text.trim();
	if (!trimmed.startsWith("{")) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(trimmed);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

/** True when a run's output text is this tool's successful payload. */
export function readTimeTrackingReportCompletion(finalText: string | null | undefined): boolean {
	if (!finalText) {
		return false;
	}
	const payload = readPayload(finalText);
	return Boolean(payload && payload.ok === true && payload.kind === "time_tracking_report");
}

/** Whether a `time_tracking_report` result reports a failure that still needs the agent. */
export function isUnfinishedTimeTrackingReportOutput(output: unknown): boolean {
	if (!output || typeof output !== "object" || Array.isArray(output)) {
		return false;
	}
	return (output as Record<string, unknown>).ok !== true;
}
