// The shape of a cross-project handoff brief.
//
// A follow-up task in another project starts with none of the decisions that produced it, so a
// one-line summary makes the next agent re-derive them and ask the user the same questions
// again. That duplicated work is what this module exists to prevent: the brief is validated
// *before* the task is created, and the error names what is missing so the caller can correct
// and retry in the same turn instead of shipping a thin task.
//
// Validation lives here, away from the command, so the rules are testable without a runtime.

export interface HandoffSectionSpec {
	key: string;
	/** Canonical heading written into the skeleton and named in errors. */
	heading: string;
	/** Accepted spellings, normalized (lowercase, no punctuation, single spaces). */
	aliases: string[];
}

export const HANDOFF_SECTIONS: HandoffSectionSpec[] = [
	{ key: "goal", heading: "Goal", aliases: ["goal", "objective"] },
	{
		key: "decisions",
		heading: "Decisions already made",
		aliases: ["decisions already made", "decisions", "answers", "settled decisions"],
	},
	{ key: "scope", heading: "Scope here", aliases: ["scope here", "scope", "in scope"] },
	{ key: "out-of-scope", heading: "Out of scope", aliases: ["out of scope", "not in scope"] },
	{ key: "contract", heading: "Contract", aliases: ["contract", "interface", "api contract"] },
	{ key: "acceptance", heading: "Acceptance", aliases: ["acceptance", "acceptance criteria", "done when"] },
];

const SKELETON_HINTS: Record<string, string> = {
	goal: "what the other project must achieve, in one or two sentences",
	decisions: "every question the user already answered, as a statement - not as an open question",
	scope: "the files, modules or endpoints this task may touch",
	"out-of-scope": "what this task must not touch, and which task owns it instead",
	contract: "the exact interface both sides code against: endpoint, payload, env var, column, type",
	acceptance: "how the next agent knows it is done, and what it should run to prove it",
};

function normalizeHeading(raw: string): string {
	return raw
		.replace(/\*\*/gu, "")
		.replace(/^#+\s*/u, "")
		.replace(/[:\s]+$/u, "")
		.replace(/[.,;]+$/u, "")
		.trim()
		.toLowerCase()
		.replace(/\s+/gu, " ");
}

function matchSection(line: string): HandoffSectionSpec | null {
	const headingMatch = /^\s{0,3}#{1,6}\s+(.+?)\s*$/u.exec(line) ?? /^\s*\*\*(.+?)\*\*\s*:?\s*$/u.exec(line);
	const candidate = headingMatch?.[1] ?? /^\s*([A-Za-z][A-Za-z0-9 '&/.,-]{1,40}):\s*$/u.exec(line)?.[1];
	if (candidate === undefined) {
		return null;
	}
	const normalized = normalizeHeading(candidate);
	return HANDOFF_SECTIONS.find((section) => section.aliases.includes(normalized)) ?? null;
}

/** Placeholder-only content does not count as a filled section. */
function hasContent(body: string): boolean {
	return body
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0 && !/^(?:tbd|todo|\.{2,}|-+|…)$/iu.test(line))
		.some((line) => line.replace(/[^A-Za-z0-9]/gu, "").length >= 2);
}

export interface HandoffBriefValidation {
	ok: boolean;
	/** Headings the brief does not contain at all. */
	missing: string[];
	/** Headings that are present but carry no content. */
	empty: string[];
}

export function validateHandoffBrief(brief: string): HandoffBriefValidation {
	const bodies = new Map<string, string[]>();
	let current: string | null = null;
	for (const line of brief.split("\n")) {
		const section = matchSection(line);
		if (section) {
			current = section.key;
			bodies.set(current, bodies.get(current) ?? []);
			continue;
		}
		if (current) {
			bodies.get(current)?.push(line);
		}
	}
	const missing: string[] = [];
	const empty: string[] = [];
	for (const section of HANDOFF_SECTIONS) {
		const body = bodies.get(section.key);
		if (body === undefined) {
			missing.push(section.heading);
			continue;
		}
		if (!hasContent(body.join("\n"))) {
			empty.push(section.heading);
		}
	}
	return { ok: missing.length === 0 && empty.length === 0, missing, empty };
}

function listProblems(validation: HandoffBriefValidation): string[] {
	const problems: string[] = [];
	if (validation.missing.length > 0) {
		problems.push(`missing section${validation.missing.length === 1 ? "" : "s"}: ${validation.missing.join(", ")}`);
	}
	if (validation.empty.length > 0) {
		problems.push(`empty section${validation.empty.length === 1 ? "" : "s"}: ${validation.empty.join(", ")}`);
	}
	return problems;
}

export function formatHandoffBriefSkeleton(): string {
	return HANDOFF_SECTIONS.map((section) => `## ${section.heading}\n${SKELETON_HINTS[section.key] ?? ""}`).join("\n\n");
}

/**
 * The message a caller sees when its brief is too thin.
 *
 * It names every problem and hands back a fillable skeleton, so the retry is mechanical rather
 * than another guessing round.
 */
export function formatHandoffBriefError(validation: HandoffBriefValidation, source: string): string {
	const skeleton = formatHandoffBriefSkeleton()
		.split("\n")
		.map((line) => `  ${line}`)
		.join("\n");
	return [
		`The handoff brief from ${source} is incomplete (${listProblems(validation).join("; ")}).`,
		"A follow-up task starts in another project with none of the decisions that produced it, so a brief that leaves these out makes the next agent re-derive them and ask the user the same questions again. Re-send the whole brief with every section filled in - pipe it so length is not a problem:",
		"",
		"  kanban task handoff --project-path <path> --brief-file - <<'BRIEF'",
		skeleton,
		"  BRIEF",
		"",
		"Replace each hint with the real content. 'None' is a valid answer where it is true.",
	].join("\n");
}

export interface HandoffPromptInput {
	brief: string;
	originTaskId: string;
	originProjectPath: string;
}

/** The brief plus the provenance block the follow-up task needs in order to trust it. */
export function buildHandoffPrompt(input: HandoffPromptInput): string {
	return [
		input.brief.trim(),
		"",
		"## Origin",
		"",
		`Filed by Kanban task \`${input.originTaskId}\` in \`${input.originProjectPath}\`. That task cannot finish until this one lands, and the decisions it already took are recorded above. Do not re-derive them, and do not ask the user for them again.`,
		"",
		"If something in the brief above is wrong or incomplete, stop and report that you are blocked, naming what is missing. Do not invent a different interface: the task that filed this one is already built against the one described above.",
	].join("\n");
}
