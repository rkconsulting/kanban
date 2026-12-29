// Invoice-format rendering of a finalized time report.
//
// The agent supplies content and hours; this module owns the layout, the decimal separator and
// the German "ss" spelling, so two reports of the same task read the same way no matter which
// model produced them. Users can copy the result straight into a billing sheet.
import type {
	RuntimeTaskTimeReport,
	RuntimeTaskTimeReportLine,
	RuntimeTaskTimeReportSections,
	RuntimeTimeTrackingLanguage,
} from "../core/api-contract";

/** Hours with one decimal: `1,5` in German, `1.5` in English. */
export function formatReportHours(hours: number, language: RuntimeTimeTrackingLanguage): string {
	const rounded = Math.round(Math.max(0, hours) * 10) / 10;
	const text = rounded.toFixed(1);
	return language === "de" ? text.replace(".", ",") : text;
}

/** German Swiss orthography: no "ß" anywhere (the customer's own convention). */
function normalizeSpelling(text: string, language: RuntimeTimeTrackingLanguage): string {
	return (language === "de" ? text.replace(/ß/gu, "ss") : text).trim();
}

function renderLines(
	lines: readonly RuntimeTaskTimeReportLine[],
	heading: string,
	language: RuntimeTimeTrackingLanguage,
	/** A change names its topic; the testing and support headings already are the topic. */
	withLabel: boolean,
) {
	return lines
		.filter((line) => line.description.trim().length > 0)
		.map((line) => {
			const description = normalizeSpelling(line.description, language);
			const subject = withLabel ? ` ${normalizeSpelling(line.label, language)}` : "";
			return `${heading}${subject} (${formatReportHours(line.hours, language)} h): ${description}`;
		});
}

/**
 * One entry, one line per field. No date/project/total header lines: those belong to the caller's
 * aggregation (a monthly sheet), which is why this switches on language rather than on format.
 */
export function renderTimeTrackingReportMarkdown(
	sections: RuntimeTaskTimeReportSections,
	language: RuntimeTimeTrackingLanguage,
): string {
	const rows =
		language === "de"
			? [
					`Aufgabe: ${normalizeSpelling(sections.task, language)}`,
					`Problem: ${normalizeSpelling(sections.problem, language)}`,
					...renderLines(sections.changes, "Anpassung", language, true),
					...renderLines(sections.testing, "Div. Testing / QA", language, false),
					...renderLines(sections.support, "Team Support", language, false),
				]
			: [
					`Task: ${normalizeSpelling(sections.task, language)}`,
					`Problem: ${normalizeSpelling(sections.problem, language)}`,
					...renderLines(sections.changes, "Change", language, true),
					...renderLines(sections.testing, "Testing / QA", language, false),
					...renderLines(sections.support, "Team support", language, false),
				];
	return rows.join("\n");
}

export interface BuildTimeReportInput {
	sections: RuntimeTaskTimeReportSections;
	language: RuntimeTimeTrackingLanguage;
	source: RuntimeTaskTimeReport["source"];
	trackedMs: number | null;
	now?: number;
	idSuffix?: string;
}

export function buildTimeTrackingReport(input: BuildTimeReportInput): RuntimeTaskTimeReport {
	const now = input.now ?? Date.now();
	return {
		id: `time-report-${now.toString(36)}-${input.idSuffix ?? Math.random().toString(36).slice(2, 8)}`,
		generatedAt: now,
		language: input.language,
		source: input.source,
		markdown: renderTimeTrackingReportMarkdown(input.sections, input.language),
		// The billable figure, kept so a timesheet export can log the same number the report claims
		// without re-parsing the prose.
		totalHours: input.sections.totalHours,
		trackedMs: input.trackedMs,
		editedAt: null,
	};
}
