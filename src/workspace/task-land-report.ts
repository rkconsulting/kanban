// The land tool's human-facing sections.
//
// The model supplies these as separate arguments so every landing carries the same shape: what it
// changed, what the operator might do next, and how a reviewer can tell the work is done. They
// describe the *work*, not the landing, so they are written before the outcome is known; they are
// stored with the land result, which is what lets a finished card keep its own account of itself.
export interface TaskLandReport {
	/** One line for the widget title. */
	headline: string;
	/** One or two lines explaining the landing in the widget. */
	subtitle: string;
	/** "What changed" — the agent's account of the work. */
	whatChanged: string;
	/** "What you might do next if this lands" — the literal value `none` is allowed. */
	nextSteps: string;
	/** "How a reviewer can tell this is done" — the criteria auto-review checks against. */
	acceptance: string;
}

export const TASK_LAND_REPORT_LIMITS = {
	headline: 80,
	subtitle: 200,
	section: 4000,
} as const;

/**
 * How far over a limit a section may be before it is clamped.
 *
 * These sections are typed by a model, and a model cannot count characters: a 206-character
 * subtitle is a normal answer, not a defect. Anything up to this factor over the limit is kept
 * exactly as written; only a real overrun is clamped, because a landing must never be refused
 * over the length of a line the user reads in a widget.
 */
const SECTION_LENGTH_TOLERANCE = 1.15;

/** A clamp prefers a word boundary, but not at the price of cutting the line in half. */
const MIN_WORD_BOUNDARY_RATIO = 0.6;

const PLACEHOLDER_PATTERN = /^<[^>]*>$|^(todo|tbd|n\/a|na|xxx|\.\.\.|…)$/i;

function clampSectionText(value: string, max: number): string {
	if (value.length <= Math.floor(max * SECTION_LENGTH_TOLERANCE)) {
		return value;
	}
	const hardCut = value.slice(0, max);
	const lastSpace = hardCut.lastIndexOf(" ");
	const body = lastSpace >= Math.floor(max * MIN_WORD_BOUNDARY_RATIO) ? hardCut.slice(0, lastSpace) : hardCut;
	return `${body.trimEnd()}…`;
}

function readSection(record: Record<string, unknown>, key: keyof TaskLandReport, max: number): string {
	const raw = record[key];
	const value = typeof raw === "string" ? raw.trim() : "";
	if (!value) {
		throw new Error(`task_land requires a non-empty "${key}".`);
	}
	if (PLACEHOLDER_PATTERN.test(value)) {
		throw new Error(`"${key}" looks like a placeholder. Write the real content.`);
	}
	return clampSectionText(value, max);
}

/**
 * Validate the report sections from raw tool input.
 *
 * Strict about *content*: a landing with a missing, empty or placeholder section is the same
 * failure the handoff brief refuses, and an advisory warning would be ignored in exactly the
 * turns that need it. Length is different — it is clamped, never a rejection, because a model
 * cannot count characters and an overrun costs the user nothing but a wrapped line.
 */
export function parseTaskLandReport(input: unknown): TaskLandReport {
	if (!input || typeof input !== "object" || Array.isArray(input)) {
		throw new Error("task_land input must be an object.");
	}
	const record = input as Record<string, unknown>;
	return {
		headline: readSection(record, "headline", TASK_LAND_REPORT_LIMITS.headline),
		subtitle: readSection(record, "subtitle", TASK_LAND_REPORT_LIMITS.subtitle),
		whatChanged: readSection(record, "whatChanged", TASK_LAND_REPORT_LIMITS.section),
		nextSteps: readSection(record, "nextSteps", TASK_LAND_REPORT_LIMITS.section),
		acceptance: readSection(record, "acceptance", TASK_LAND_REPORT_LIMITS.section),
	};
}
