// The finalization prompt and its two built-in language templates.
//
// The model supplies content and hours as structured tool arguments; Kanban renders the invoice
// format itself (`time-tracking-report.ts`), so these templates describe *what* to say rather than
// how to lay it out. Everything in `{{…}}` is documented next to the builder so the settings UI can
// list the tokens automatically.
import type { RuntimeTimeTrackingLanguage } from "../core/api-contract";

export const TIME_TRACKING_PROMPT_TOKENS = [
	"language",
	"style",
	"format",
	"task_title",
	"task_prompt",
	"commits",
	"files",
	"time_tracking",
	"manual_positions",
	"reading_estimate",
	"land_next_steps",
] as const;

export const DEFAULT_TIME_TRACKING_PROMPT_EN = `You are writing one invoice-style time-tracking report line for a single task.

Call the \`time_tracking_report\` tool exactly once with the sections below. Do not write the report in prose and do not finish the turn with a summary — the tool call IS the deliverable.

Language: {{language}}. {{style}}
Output conventions: {{format}}

The task: {{task_title}}
The user's original request: {{task_prompt}}

What the agent actually did, from git:
{{commits}}
Changed files:
{{files}}

Measured time on this task:
{{time_tracking}}

Manually entered positions. These MUST appear in the report with the given durations:
{{manual_positions}}

Average time the user spent reading between agent turns (an estimate, for context only):
{{reading_estimate}}

What the agent said the operator might do next when it landed the work:
{{land_next_steps}}

Rules:
- Group the work into a few purposes, not one line per commit.
- "changes" describes the adjustments, "testing" the QA work, and "support" only coordination or hand-over that the commits actually show. A pure feature has no support line.
- Every line carries realistic hours with one decimal. Keep the sum of the lines equal to totalHours.
- Round totalHours to the nearest half hour (…,0 or …,5).
- Never invent work that the commits and the request do not support. When something is unclear, describe it generally.
- Keep the problem statement in the user's domain language and keep product names.
- Also estimate the work that happened around the tracked time, as \`preTask\` and \`postTask\` (each \`{ hours, reason }\`, or omit one when there is nothing to estimate): \`preTask\` is user time before the task started (a bug report, a meeting, brainstorming), \`postTask\` is what a successful deployment needs afterwards. Ground the post-task estimate in the next steps above. Keep both small and realistic — 0.5 h steps, and use the reason line to say what the estimate covers.`;

export const DEFAULT_TIME_TRACKING_PROMPT_DE = `Du schreibst eine rechnungsartige Zeiterfassungs-Position für eine einzelne Aufgabe.

Rufe das Tool \`time_tracking_report\` genau einmal mit den unten genannten Abschnitten auf. Schreibe den Report nicht als Prosa und beende den Turn nicht mit einer Zusammenfassung — der Tool-Aufruf IST das Ergebnis.

Sprache: {{language}}. {{style}}
Ausgabe-Konventionen: {{format}}

Die Aufgabe: {{task_title}}
Die ursprüngliche Anfrage: {{task_prompt}}

Was der Agent laut Git tatsächlich gemacht hat:
{{commits}}
Geänderte Dateien:
{{files}}

Gemessene Zeit für diese Aufgabe:
{{time_tracking}}

Manuell erfasste Positionen. Diese MÜSSEN mit den angegebenen Dauern im Report erscheinen:
{{manual_positions}}

Durchschnittliche Lesezeit des Nutzers zwischen den Agent-Turns (Schätzung, nur als Kontext):
{{reading_estimate}}

Was der Agent beim Landen als nächste Schritte für den Betrieb genannt hat:
{{land_next_steps}}

Regeln:
- Fasse die Arbeit zu wenigen Themen zusammen, nicht eine Zeile pro Commit.
- "changes" beschreibt die Anpassungen, "testing" die QA-Arbeit und "support" nur Abstimmung oder Übergabe, die die Commits wirklich belegen. Ein reines Feature hat keine Support-Zeile.
- Jede Zeile bekommt realistische Stunden mit einer Nachkommastelle. Die Summe der Zeilen muss totalHours ergeben.
- Runde totalHours auf die nächste halbe Stunde (…,0 oder …,5).
- Erfinde keine Arbeit, die Commits und Anfrage nicht hergeben. Wenn etwas unklar ist, formuliere allgemein.
- Die Problembeschreibung bleibt in der Fachsprache des Nutzers, Produktnamen bleiben erhalten.
- Schätze zusätzlich die Arbeit rund um die erfasste Zeit, als \`preTask\` und \`postTask\` (jeweils \`{ hours, reason }\`, oder eines weglassen, wenn nichts zu schätzen ist): \`preTask\` ist Nutzerzeit vor dem Task (eine Fehlermeldung, ein Meeting, Brainstorming), \`postTask\` ist, was eine erfolgreiche Auslieferung danach braucht. Stütze die Post-Schätzung auf die oben genannten nächsten Schritte. Halte beide klein und realistisch — 0,5-h-Schritte, und die Begründung sagt, was die Schätzung abdeckt.`;

export const DEFAULT_TIME_TRACKING_PROMPTS: Record<RuntimeTimeTrackingLanguage, string> = {
	en: DEFAULT_TIME_TRACKING_PROMPT_EN,
	de: DEFAULT_TIME_TRACKING_PROMPT_DE,
};

export interface TimeTrackingPromptVars {
	language: string;
	style: string;
	format: string;
	taskTitle: string;
	taskPrompt: string;
	commits: string;
	files: string;
	timeTracking: string;
	manualPositions: string;
	readingEstimate: string;
	landNextSteps: string;
}

function applyTokens(template: string, vars: TimeTrackingPromptVars): string {
	const replacements: Record<string, string> = {
		language: vars.language,
		style: vars.style,
		format: vars.format,
		task_title: vars.taskTitle,
		task_prompt: vars.taskPrompt,
		commits: vars.commits,
		files: vars.files,
		time_tracking: vars.timeTracking,
		manual_positions: vars.manualPositions,
		reading_estimate: vars.readingEstimate,
		land_next_steps: vars.landNextSteps,
	};
	return template.replace(/\{\{(\w+)\}\}/gu, (match, token: string) => replacements[token] ?? match);
}

/** Renders the saved template; an empty template falls back to the built-in one for the language. */
export function renderTimeTrackingPrompt(input: {
	template: string;
	language: RuntimeTimeTrackingLanguage;
	vars: TimeTrackingPromptVars;
}): string {
	const template = input.template.trim().length > 0 ? input.template : DEFAULT_TIME_TRACKING_PROMPTS[input.language];
	return applyTokens(template, input.vars);
}
