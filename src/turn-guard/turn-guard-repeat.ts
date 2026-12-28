// The repeat trigger of the turn guard: "is the agent going in circles?".
//
// Every agent-loop iteration is a separate model request, and what it *does* is a tool call whose
// name and input are visible to Kanban. A model that is stuck re-issues the same call with the same
// input, or alternates between two of them while its reasoning repeats — which is exactly what a
// session burning minutes on `editor README.md` / `run_commands …` looked like.
//
// So the signal is the tool call, not the prose: counting identical `(toolName, input)` pairs inside
// a short window catches a one-call loop *and* a two-call alternation (each of the two appears
// `threshold` times in the window), while a legitimately long task keeps changing what it calls.
//
// Two things decide whether two calls *are* the same, and both were wrong once:
//
//   * The identity is the **whole call** — the tool name plus a hash of its complete input. The
//     display summary the card shows (`cline-tool-call-display.ts`) truncates on purpose: `editor`
//     reduces to `command path` and `run_commands` to the first line of the first command, so
//     counting that text called five different edits of one file — or five different heredoc
//     scripts — "the same step". The summary is still carried, but only as the human label the
//     modal shows.
//   * A call that is **waiting** is not a loop. There is no wait tool in the SDK, so an agent
//     waiting on a background process polls with `run_commands` + `sleep`, and that call is
//     identical every time it is issued. Waiting is self-limiting and the spend guard already
//     bounds what it costs, so those calls never enter the window.
//
// What this deliberately does not use: assistant text repetition (a legit reply can be similar
// twice), iteration count alone (a long task has many), and wall-clock (a slow model is not a loop).
// False positives are survivable by design: the stop is a Pause, and the user's confirmation
// resumes the same conversation.
import { createHash } from "node:crypto";

/** The floor for how many recent calls the detector looks at. */
export const LOOP_SIGNATURE_WINDOW = 12;

/**
 * A two-call alternation puts each call `threshold` times in `2 × threshold` calls, so the window
 * has to grow with the threshold or raising it would stop catching the case it exists for.
 */
export const LOOP_SIGNATURE_WINDOW_MULTIPLIER = 2;

/** How many recent calls the detector looks at for a given threshold. */
export function repeatSignatureWindow(threshold: number): number {
	if (!Number.isFinite(threshold) || threshold < 2) {
		return LOOP_SIGNATURE_WINDOW;
	}
	return Math.max(LOOP_SIGNATURE_WINDOW, Math.ceil(threshold) * LOOP_SIGNATURE_WINDOW_MULTIPLIER);
}

export interface RepeatSignature {
	/** `toolName::<hash of the whole input>`: the only part that is ever compared. */
	key: string;
	/** The tool as the card names it, so the guard can say what repeated. */
	toolName: string | null;
	/** The display summary of the call — the modal's label, never part of the comparison. */
	detail: string;
}

export interface RepeatedToolCall {
	/** The signature key that repeated. */
	signature: string;
	/** The tool and its input summary, so the guard can name what repeated. */
	toolName: string | null;
	detail: string;
	/** How many times that signature occurred inside the window. */
	repeats: number;
}

const SLEEP_COMMAND_PATTERN = /\bsleep\s+\d/;

function normalizeToolKey(toolName: string | null | undefined): string {
	return (toolName ?? "").toLowerCase().replace(/[^a-z]/g, "");
}

/**
 * A canonical form of any tool input: key order cannot change the hash, and nothing is dropped.
 * The inputs are small (an edit, a command list), so this is a cheap read on the tool-call path.
 */
function canonicalizeToolInput(value: unknown, seen: Set<unknown> = new Set()): string {
	if (value === null) {
		return "null";
	}
	const type = typeof value;
	if (type === "string") {
		return JSON.stringify(value);
	}
	if (type === "number") {
		return Number.isFinite(value as number) ? String(value) : JSON.stringify(String(value));
	}
	if (type === "boolean" || type === "bigint") {
		return String(value);
	}
	if (type === "undefined") {
		return "undefined";
	}
	if (Array.isArray(value)) {
		return `[${value.map((item) => canonicalizeToolInput(item, seen)).join(",")}]`;
	}
	if (type === "object") {
		const record = value as Record<string, unknown>;
		if (seen.has(record)) {
			return "[circular]";
		}
		seen.add(record);
		const entries = Object.keys(record)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${canonicalizeToolInput(record[key], seen)}`);
		seen.delete(record);
		return `{${entries.join(",")}}`;
	}
	return `[${type}]`;
}

/** Nothing to compare: an unnamed tool, or a call whose input carries no information. */
function isEmptyToolInput(toolInput: unknown): boolean {
	if (toolInput === null || toolInput === undefined) {
		return true;
	}
	const canonical = canonicalizeToolInput(toolInput);
	return canonical === '""' || canonical === "{}" || canonical === "[]";
}

/**
 * Whether this call is only *waiting*: there is no wait tool in the SDK, so an agent polling a
 * background process issues `run_commands` with a `sleep` over and over. Such a call is never fed
 * to the repeat window.
 */
export function isWaitToolCall(toolName: string | null | undefined, parsedInput: unknown): boolean {
	if (normalizeToolKey(toolName) !== "runcommands") {
		return false;
	}
	if (typeof parsedInput === "string") {
		return SLEEP_COMMAND_PATTERN.test(parsedInput);
	}
	const commands = (parsedInput as { commands?: unknown } | null)?.commands;
	if (typeof commands === "string") {
		return SLEEP_COMMAND_PATTERN.test(commands);
	}
	if (!Array.isArray(commands)) {
		return false;
	}
	return commands.some((command) => typeof command === "string" && SLEEP_COMMAND_PATTERN.test(command));
}

/**
 * The comparable signature of one tool call, or `null` when there is nothing to compare.
 *
 * `toolName` is the raw tool name the signature is keyed on; `displayToolName` and `detail` come
 * from `getClineToolCallDisplay`, so the loop detector and the card never disagree about what to
 * *call* the repeated step.
 */
export function createToolCallSignature(input: {
	toolName: string | null | undefined;
	toolInput: unknown;
	displayToolName?: string | null;
	detail?: string | null;
}): RepeatSignature | null {
	const name = input.toolName?.trim() ?? "";
	if (name.length === 0 || isEmptyToolInput(input.toolInput)) {
		return null;
	}
	const canonical = canonicalizeToolInput(input.toolInput);
	const hash = createHash("sha256").update(`${name}\u0000${canonical}`).digest("hex").slice(0, 16);
	const displayName = input.displayToolName?.trim() || name;
	const detail = input.detail?.trim() || canonical.slice(0, 120);
	return { key: `${name}::${hash}`, toolName: displayName, detail };
}

/** Appends one signature, keeping only the window the detector reads. */
export function pushToolCallSignature(
	history: readonly RepeatSignature[],
	signature: RepeatSignature,
	window = LOOP_SIGNATURE_WINDOW,
): RepeatSignature[] {
	const next = [...history, signature];
	return next.length > window ? next.slice(next.length - window) : next;
}

/**
 * Fires when the most recent call has already happened `threshold` times in the window. Called only
 * for a call that just started, so the count includes it.
 */
export function detectRepeatedToolCall(
	history: readonly RepeatSignature[],
	threshold: number,
): RepeatedToolCall | null {
	if (!Number.isFinite(threshold) || threshold < 2 || history.length === 0) {
		return null;
	}
	const latest = history[history.length - 1];
	if (!latest) {
		return null;
	}
	let repeats = 0;
	for (const entry of history) {
		if (entry.key === latest.key) {
			repeats += 1;
		}
	}
	if (repeats < threshold) {
		return null;
	}
	return {
		signature: latest.key,
		toolName: latest.toolName,
		detail: latest.detail,
		repeats,
	};
}
