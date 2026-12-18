// What a compaction did, in the words and numbers the transcript and the log show.
//
// Pure on purpose: the sizes and the shortfall are the only facts worth reporting, and both the
// note and any later surface (a tooltip, a statistics readout) must agree on them.
import type { RuntimeTaskCompactionStats } from "../core/api-contract";
import type { ContextCompactionReport } from "./cline-history-compaction";

/** `12_345` → `"12.3k"`, so a transcript note stays one short clause. */
export function formatTokenCount(tokens: number): string {
	if (!Number.isFinite(tokens) || tokens <= 0) {
		return "0";
	}
	return tokens < 1000 ? `${Math.round(tokens)}` : `${(tokens / 1000).toFixed(1)}k`;
}

/**
 * The transcript line for a compaction.
 *
 * "Compacted the conversation" alone says nothing about whether it helped, so the size before
 * (measured by the provider) and after (our estimate, until the next request reports its own) are
 * both named — and a compaction that fell short of the target says so instead of implying success.
 */
export function describeCompactionNote(
	reason: RuntimeTaskCompactionStats["reason"],
	report: ContextCompactionReport,
	measuredBefore: number | null,
): string {
	const before = measuredBefore === null ? null : formatTokenCount(measuredBefore);
	const after = formatTokenCount(report.estimateAfter);
	const change = before === null ? `about ${after} tokens now` : `${before} → about ${after}`;
	const head =
		reason === "overflow"
			? `The provider rejected that request for context size, so Kanban compacted the conversation (${change}) and retried it.`
			: reason === "proactive"
				? `The conversation was nearing the model's context limit (${change}), so Kanban compacted it before sending.`
				: `Compacted the conversation (${change}).`;
	return report.targetMet
		? head
		: `${head} It is still above this task's target, so the next request may still be close to the limit.`;
}
