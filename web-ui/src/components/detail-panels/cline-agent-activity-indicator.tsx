// The single line above the composer that says what the agent is doing right now.
//
// The label comes from `resolveAgentActivityStatus` (the session summary), so it reads
// "Replying…" while text streams and "Using Read(src/index.ts)" while a tool runs. The braille
// spinner stays in every phase — it is the "this is live" mark, not a thinking-only decoration —
// and a phase-local elapsed time tells the user how long that particular step has taken.
import React, { useState } from "react";

import { ShimmeringText } from "@/components/ui/text-shimmer";
import type { AgentActivityPhase, AgentActivityStatus } from "@/utils/agent-activity-status";
import { formatElapsed } from "@/utils/format-elapsed";
import { useInterval } from "@/utils/react-use";

const BRAILLE_SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;
const BRAILLE_SPINNER_INTERVAL_MS = 80;
const ELAPSED_TICK_MS = 1_000;

const BrailleSpinner = React.memo(function BrailleSpinner() {
	const [frameIndex, setFrameIndex] = useState(0);

	useInterval(() => {
		setFrameIndex((current) => (current + 1) % BRAILLE_SPINNER_FRAMES.length);
	}, BRAILLE_SPINNER_INTERVAL_MS);

	return (
		<span
			aria-hidden="true"
			data-testid="cline-agent-activity-spinner"
			className="inline-flex w-[1ch] shrink-0 justify-center font-mono text-sm leading-none text-text-tertiary"
		>
			{BRAILLE_SPINNER_FRAMES[frameIndex]}
		</span>
	);
});

/**
 * Seconds since the current phase began. Keyed on the phase, not on the summary object: the
 * summary changes on every streamed chunk, and a timer that reset there would never count.
 */
function usePhaseElapsedSeconds(phase: AgentActivityPhase): number {
	const [tracked, setTracked] = useState(() => ({ phase, startedAt: Date.now() }));
	if (tracked.phase !== phase) {
		setTracked({ phase, startedAt: Date.now() });
	}
	const [nowTick, setNowTick] = useState(() => Date.now());
	useInterval(() => setNowTick(Date.now()), ELAPSED_TICK_MS);
	return Math.max(0, Math.floor((nowTick - tracked.startedAt) / 1000));
}

export const ClineAgentActivityIndicator = React.memo(function ClineAgentActivityIndicator({
	status,
}: {
	status: AgentActivityStatus;
}) {
	const elapsedSeconds = usePhaseElapsedSeconds(status.phase);

	return (
		<div className="px-1.5" role="status" aria-live="polite">
			<div className="flex min-w-0 items-center gap-1.5">
				<BrailleSpinner />
				<ShimmeringText
					text={status.label}
					className="min-w-0 truncate text-sm"
					duration={2.5}
					spread={5}
					repeatDelay={0}
					startOnView={false}
				/>
				{elapsedSeconds > 0 ? (
					// Outside the live region's meaning: a per-second announcement would drown the
					// phase change, which is the only part a screen reader should hear.
					<span
						aria-hidden="true"
						title="Time spent in this step"
						className="shrink-0 text-xs tabular-nums text-text-tertiary"
						data-testid="cline-agent-activity-elapsed"
					>
						{formatElapsed(elapsedSeconds * 1_000)}
					</span>
				) : null}
			</div>
		</div>
	);
});
