// The land's step ladder: where it is, what it already finished, and where it stopped.
//
// A land is a sequence of git operations a waiting human cannot see, so the widget has to say
// which one is running. The steps are the land's own phases (never guessed from output text), and
// the connector between two steps turns green exactly as far as the land got — which is also what
// makes a failure readable: the ladder shows the step it stopped at.
import { Check, XCircle } from "lucide-react";
import type { ReactElement } from "react";
import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";

import {
	resolveTaskLandPhaseState,
	TASK_LAND_PHASE_LABELS,
	TASK_LAND_PHASES,
	type TaskLandPhase,
	type TaskLandPhaseState,
	type TaskLandWidgetState,
} from "./task-land-phases";

function PhaseMark({ phaseState }: { phaseState: TaskLandPhaseState }): ReactElement {
	if (phaseState === "done") {
		return <Check size={11} strokeWidth={3} className="shrink-0 text-status-green" />;
	}
	if (phaseState === "current") {
		return <Spinner size={11} className="shrink-0" />;
	}
	if (phaseState === "failed") {
		return <XCircle size={11} className="shrink-0 text-status-red" />;
	}
	return <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-surface-4" />;
}

function phaseLabelClassName(phaseState: TaskLandPhaseState): string {
	if (phaseState === "current") {
		return "font-medium text-text-primary";
	}
	if (phaseState === "failed") {
		return "text-status-red";
	}
	return phaseState === "done" ? "text-text-secondary" : "text-text-tertiary";
}

export interface TaskLandStepperProps {
	activePhase: TaskLandPhase | null;
	state: TaskLandWidgetState;
}

export function TaskLandStepper({ activePhase, state }: TaskLandStepperProps): ReactElement {
	return (
		<ol aria-label="Landing steps" className="mt-2 flex items-center gap-1">
			{TASK_LAND_PHASES.map((phase, index) => {
				const phaseState = resolveTaskLandPhaseState(index, activePhase, state);
				return (
					<li key={phase} className={cn("flex items-center gap-1", index > 0 && "min-w-0 flex-1")}>
						{index > 0 ? (
							<span
								aria-hidden
								className={cn(
									"mx-0.5 h-px min-w-2 flex-1",
									phaseState === "pending" ? "bg-border" : "bg-status-green/50",
								)}
							/>
						) : null}
						<span
							aria-current={phaseState === "current" ? "step" : undefined}
							className="flex shrink-0 items-center gap-1 whitespace-nowrap"
						>
							<PhaseMark phaseState={phaseState} />
							<span className={cn("text-[11px]", phaseLabelClassName(phaseState))}>
								{TASK_LAND_PHASE_LABELS[phase]}
							</span>
						</span>
					</li>
				);
			})}
		</ol>
	);
}
