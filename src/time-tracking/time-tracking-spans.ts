// "How long did the user spend reading between agent turns?", derived from the transcript.
//
// Nothing is stored: the persisted chat already timestamps every message, so the figure is
// computed when the dialog asks for it. It is an estimate by definition, so it never enters the
// tracked counters and is reported separately.
import type { RuntimeTaskTimeBetweenTurn } from "../core/api-contract";

/** A gap longer than this is the user being away, not reading — exclude it from the mean. */
export const MAX_READING_SPAN_MS = 4 * 60 * 60 * 1000;
/** Only the newest spans describe how this task actually went, not last week's. */
export const MAX_READING_SPANS = 50;

export interface TranscriptSpanMessage {
	role: string;
	createdAt: number;
}

/**
 * Pairs each agent turn's last assistant message with the next user message. A user message with
 * no preceding assistant turn (the kickoff) has no gap to measure.
 */
export function resolveBetweenTurnReading(
	messages: readonly TranscriptSpanMessage[],
): RuntimeTaskTimeBetweenTurn | null {
	const ordered = messages
		.filter((message) => Number.isFinite(message.createdAt))
		.slice()
		.sort((left, right) => left.createdAt - right.createdAt);
	const spans: number[] = [];
	let lastAssistantAt: number | null = null;
	for (const message of ordered) {
		if (message.role === "assistant") {
			lastAssistantAt = message.createdAt;
			continue;
		}
		if (message.role !== "user" || lastAssistantAt === null) {
			continue;
		}
		const span = message.createdAt - lastAssistantAt;
		lastAssistantAt = null;
		if (span <= 0 || span > MAX_READING_SPAN_MS) {
			continue;
		}
		spans.push(span);
	}
	const recent = spans.slice(-MAX_READING_SPANS);
	if (recent.length === 0) {
		return null;
	}
	const totalMs = recent.reduce((sum, span) => sum + span, 0);
	return {
		totalMs,
		meanMs: Math.round(totalMs / recent.length),
		samples: recent.length,
	};
}
