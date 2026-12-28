// What the guard stopped the turn for, in one sentence.
//
// Shared by the confirmation dialog and the row above the composer, so the two surfaces that can
// answer the same question can never word it differently. It states the facts; the button beside it
// carries the question.
import type { ReactElement } from "react";

import type { RuntimeTaskGuardPending } from "@/runtime/types";
import { formatCostUsdDetailed } from "@/utils/format-usage";

export interface TurnGuardSentenceProps {
	pending: RuntimeTaskGuardPending;
}

export function TurnGuardSentence({ pending }: TurnGuardSentenceProps): ReactElement {
	if (pending.kind === "spend") {
		return (
			<>
				This task has spent <strong>{formatCostUsdDetailed(pending.spentUsd)}</strong> and reached its{" "}
				<strong>{formatCostUsdDetailed(pending.limitUsd)}</strong> allowance.
			</>
		);
	}
	const what = pending.toolName ? `${pending.toolName} (${pending.detail})` : pending.detail;
	return (
		<>
			The agent repeated the same step <strong>{pending.repeats} times</strong>:{" "}
			<span className="font-mono">{what}</span>.
		</>
	);
}
