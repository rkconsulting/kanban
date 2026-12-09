// What the auto-continue loop has actually done on this project.
//
// Derived from the session summaries by the runtime, so the numbers cover every task in the
// project (including Done) and survive a restart. The point of the block is the last line: a
// judge that cannot be reached is reported here instead of silently stopping every nudge.

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { fetchAutoContinueDiagnostics } from "@/runtime/auto-continue-query";
import type { RuntimeAutoContinueDiagnostics } from "@/runtime/types";

export interface AutoContinueHealthProps {
	workspaceId: string | null;
	/** Bumped by the settings section after a save, so the numbers reflect the new settings. */
	refreshKey: number;
}

export function AutoContinueHealth({ workspaceId, refreshKey }: AutoContinueHealthProps): React.ReactElement {
	const [diagnostics, setDiagnostics] = useState<RuntimeAutoContinueDiagnostics | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [localRefreshKey, setLocalRefreshKey] = useState(0);

	useEffect(() => {
		let isActive = true;
		setIsLoading(true);
		setError(null);
		void fetchAutoContinueDiagnostics(workspaceId)
			.then((next) => {
				if (isActive) {
					setDiagnostics(next);
				}
			})
			.catch((cause: unknown) => {
				if (isActive) {
					setError(cause instanceof Error ? cause.message : String(cause));
				}
			})
			.finally(() => {
				if (isActive) {
					setIsLoading(false);
				}
			});
		return () => {
			isActive = false;
		};
	}, [workspaceId, refreshKey, localRefreshKey]);

	return (
		<div className="grid gap-2 rounded-md border border-border bg-surface-2 p-3">
			<div className="flex items-center justify-between">
				<p className="m-0 text-[13px] font-medium text-text-primary">Activity</p>
				<Button
					size="xs"
					variant="ghost"
					disabled={isLoading}
					onClick={() => setLocalRefreshKey((current) => current + 1)}
				>
					{isLoading ? <Spinner size={12} /> : "Refresh"}
				</Button>
			</div>
			{error ? <p className="m-0 text-[12px] text-status-red">{error}</p> : null}
			{diagnostics ? (
				<>
					<p className="m-0 text-[12px] text-text-secondary">
						{diagnostics.totals.decisions} decision{diagnostics.totals.decisions === 1 ? "" : "s"} ·{" "}
						{diagnostics.totals.nudges} nudge{diagnostics.totals.nudges === 1 ? "" : "s"} ·{" "}
						{diagnostics.totals.stops} stop{diagnostics.totals.stops === 1 ? "" : "s"} · $
						{diagnostics.totals.costUsd.toFixed(4)} judged
					</p>
					<p className="m-0 text-[12px] text-text-tertiary">
						{diagnostics.effective.judgeConfigured
							? `Judge ready (${diagnostics.effective.provider}, ${diagnostics.effective.model}).`
							: "No judge key configured — tier 0 decides alone."}
					</p>
					{diagnostics.totals.judgeFailures > 0 ? (
						<p className="m-0 text-[12px] text-status-orange">
							{diagnostics.totals.judgeFailures} judge failure
							{diagnostics.totals.judgeFailures === 1 ? "" : "s"}; those turns were not nudged.
						</p>
					) : null}
					{diagnostics.lastError ? (
						<p className="m-0 text-[12px] text-status-red">
							Last judge error (task {diagnostics.lastError.taskId}): {diagnostics.lastError.message}
						</p>
					) : null}
				</>
			) : null}
		</div>
	);
}
