// Text that is a serialization, not prose.
//
// Two things that are not the agent's words can reach a "message" path: the payload a completing
// tool returns (it becomes the run's `outputText`) and a tool call a provider surfaced as text.
// Neither belongs in the transcript — a `task_land` report is the widget's job, and a raw tool
// call is an implementation detail of the loop. The checks are whole-text only, so JSON a model
// deliberately shows the user inside its reply is never swallowed.
type JsonRecord = Record<string, unknown>;

const TOOL_NAME_KEYS = ["name", "tool", "toolName"] as const;
const TOOL_INPUT_KEYS = ["arguments", "input", "parameters", "args"] as const;
const TOOL_CALL_COLLECTION_KEYS = ["tool_calls", "tool_use", "toolCalls"] as const;

function readWholeJson(text: string | null | undefined): unknown {
	const trimmed = text?.trim();
	if (!trimmed || !(trimmed.startsWith("{") || trimmed.startsWith("["))) {
		return null;
	}
	try {
		return JSON.parse(trimmed) as unknown;
	} catch {
		return null;
	}
}

function isRecord(value: unknown): value is JsonRecord {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasToolCallShape(record: JsonRecord): boolean {
	const call = isRecord(record.function) ? record.function : null;
	if (call && typeof call.name === "string" && TOOL_INPUT_KEYS.some((key) => key in call)) {
		return true;
	}
	const named = TOOL_NAME_KEYS.some((key) => typeof record[key] === "string");
	return named && TOOL_INPUT_KEYS.some((key) => key in record);
}

function isToolCallCollectionRecord(record: JsonRecord): boolean {
	return TOOL_CALL_COLLECTION_KEYS.some((key) => Array.isArray(record[key]));
}

/** Whether the whole text is a serialized tool call (an `assistant` message that is really one). */
export function isSerializedToolCallText(text: string | null | undefined): boolean {
	const value = readWholeJson(text);
	if (Array.isArray(value)) {
		return value.length > 0 && value.every((entry) => isRecord(entry) && hasToolCallShape(entry));
	}
	if (!isRecord(value)) {
		return false;
	}
	return hasToolCallShape(value) || isToolCallCollectionRecord(value);
}

/**
 * Whether the whole text is a `task_land` result payload — successful or not.
 *
 * The tool's own JSON is written into the result, and a run that ended on it makes that JSON the
 * run's `outputText`. The widget is the surface for the landing; a copy as assistant prose is not.
 */
export function isTaskLandToolPayloadText(text: string | null | undefined): boolean {
	const value = readWholeJson(text);
	if (!isRecord(value)) {
		return false;
	}
	const hasOutcome = typeof value.outcome === "string";
	const hasLandFacts = "ok" in value || isRecord(value.report) || typeof value.commitId === "string";
	return hasOutcome && hasLandFacts;
}

/**
 * Whether a whole text may be written to the transcript as the agent's own words.
 *
 * Used at every point where a complete text becomes an assistant message — the events, the run's
 * final text, and rehydrated history — so the three surfaces cannot disagree.
 */
export function shouldWriteAssistantText(text: string | null | undefined): boolean {
	return !isSerializedToolCallText(text) && !isTaskLandToolPayloadText(text);
}
