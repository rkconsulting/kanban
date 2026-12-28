// Settings for the two turn guard triggers.
//
// Both are on by default: a forgotten agent costs money and a looping one costs more, and a guard
// stop is non-destructive (the same Pause machinery), so a false positive costs one click rather
// than a lost turn. The wording states the two honest limitations — a request's cost is only known
// after it completes, and "repeated" means the same tool with the same input.
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ToggleRow } from "@/components/ui/toggle-row";
import { useTurnGuardSettings } from "@/hooks/use-turn-guard-settings";

interface DraftSettings {
	spendGuardEnabled: boolean;
	spendEveryUsd: string;
	repeatGuardEnabled: boolean;
	repeatThreshold: string;
}

const INPUT_CLASS =
	"w-28 rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-text-primary font-mono focus:border-border-focus focus:outline-none disabled:opacity-40";

function parseEveryUsd(value: string): number | null {
	const parsed = Number.parseFloat(value);
	return Number.isFinite(parsed) && parsed >= 0.01 ? parsed : null;
}

function parseRepeatThreshold(value: string): number | null {
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed >= 2 && parsed <= 50 ? parsed : null;
}

export function TurnGuardSection(): React.ReactElement {
	const { settings, isSaving, error, save } = useTurnGuardSettings();
	const [draft, setDraft] = useState<DraftSettings | null>(null);

	// Re-seed whenever the persisted settings land, so the panel always shows what is on disk.
	useEffect(() => {
		if (!settings) {
			setDraft(null);
			return;
		}
		setDraft({
			spendGuardEnabled: settings.spendGuardEnabled,
			spendEveryUsd: String(settings.spendEveryUsd),
			repeatGuardEnabled: settings.repeatGuardEnabled,
			repeatThreshold: String(settings.repeatThreshold),
		});
	}, [settings]);

	if (!draft) {
		return <p className="text-text-secondary text-[13px] m-0">Loading guard settings…</p>;
	}

	const update = (patch: Partial<DraftSettings>) =>
		setDraft((current) => (current ? { ...current, ...patch } : current));
	const everyUsd = parseEveryUsd(draft.spendEveryUsd);
	const repeatThreshold = parseRepeatThreshold(draft.repeatThreshold);
	const isValid = everyUsd !== null && repeatThreshold !== null;

	const handleSave = async () => {
		if (everyUsd === null || repeatThreshold === null) {
			return;
		}
		await save({
			spendGuardEnabled: draft.spendGuardEnabled,
			spendEveryUsd: everyUsd,
			repeatGuardEnabled: draft.repeatGuardEnabled,
			repeatThreshold,
		});
	};

	return (
		<div className="grid gap-3">
			<ToggleRow
				label="Pause a turn when the task reaches a spend step"
				checked={draft.spendGuardEnabled}
				disabled={isSaving}
				onChange={(checked) => update({ spendGuardEnabled: checked })}
			/>
			<label className="flex flex-wrap items-center gap-2 text-[13px] text-text-primary">
				<span>Ask me for every</span>
				<span className="text-text-secondary">$</span>
				<input
					type="number"
					min={0.01}
					step={1}
					value={draft.spendEveryUsd}
					disabled={isSaving || !draft.spendGuardEnabled}
					onChange={(event) => update({ spendEveryUsd: event.target.value })}
					className={INPUT_CLASS}
				/>
				<span>this task spends</span>
			</label>
			<p className="text-text-secondary text-[13px] m-0">
				The guard stops the turn at the next multiple of this amount (once per step) and asks you to confirm before
				more money is spent. A request&apos;s cost is only known once it completes, so one request can cross a step
				by its own cost. Tasks whose provider reports no cost are never stopped.
			</p>

			<ToggleRow
				label="Pause a turn that keeps repeating the same step"
				checked={draft.repeatGuardEnabled}
				disabled={isSaving}
				onChange={(checked) => update({ repeatGuardEnabled: checked })}
			/>
			<label className="flex flex-wrap items-center gap-2 text-[13px] text-text-primary">
				<span>Pause after</span>
				<input
					type="number"
					min={2}
					max={50}
					step={1}
					value={draft.repeatThreshold}
					disabled={isSaving || !draft.repeatGuardEnabled}
					onChange={(event) => update({ repeatThreshold: event.target.value })}
					className={INPUT_CLASS}
				/>
				<span>identical tool calls</span>
			</label>
			<p className="text-text-secondary text-[13px] m-0">
				A stuck agent re-issues the same tool with the same <em>complete</em> input (or alternates between two of
				them) while its reasoning repeats. Two calls are the same only when the whole call matches — five different
				edits of one file are five different calls — and a call that is only waiting (<code>sleep</code>) is never
				counted. The count is per turn, and confirming lets the same call repeat that many times again.
			</p>

			<div className="flex items-center justify-between">
				{error ? <p className="text-status-red text-[13px] m-0">{error}</p> : <span />}
				<Button size="sm" disabled={isSaving || !isValid} onClick={() => void handleSave()}>
					Save settings
				</Button>
			</div>
		</div>
	);
}
