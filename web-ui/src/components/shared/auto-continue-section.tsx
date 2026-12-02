// Auto-continue settings: nudge an agent that stopped mid-task instead of finishing.
//
// The decision is made runtime-side (`evaluateAutoContinue`) because tier 1 calls Jev through
// OpenRouter, and that key never leaves the runtime — this panel can only tell you whether one is
// already configured, never read it back.
import * as RadixSwitch from "@radix-ui/react-switch";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useAutoContinueSettings } from "@/hooks/use-auto-continue-settings";

export interface AutoContinueSectionProps {
	workspaceId: string | null;
}

interface DraftSettings {
	enabled: boolean;
	apiKey: string;
	model: string;
	finishedThreshold: string;
	nudgeBudget: string;
}

function parseThreshold(value: string): number | null {
	const parsed = Number.parseFloat(value);
	return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : null;
}

function parseBudget(value: string): number | null {
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed >= 1 ? parsed : null;
}

export function AutoContinueSection({ workspaceId }: AutoContinueSectionProps): React.ReactElement {
	const { settings, isSaving, save } = useAutoContinueSettings(workspaceId);
	const [draft, setDraft] = useState<DraftSettings | null>(null);
	const [saveError, setSaveError] = useState<string | null>(null);

	// Re-seed the draft whenever the persisted settings land, so the panel always reflects disk.
	useEffect(() => {
		if (!settings) {
			setDraft(null);
			return;
		}
		setDraft({
			enabled: settings.enabled,
			apiKey: "",
			model: settings.model,
			finishedThreshold: String(settings.finishedThreshold),
			nudgeBudget: String(settings.nudgeBudget),
		});
	}, [settings]);

	if (!settings || !draft) {
		return <p className="text-text-secondary text-[13px] m-0">Loading auto-continue settings…</p>;
	}

	const update = (patch: Partial<DraftSettings>) => {
		setSaveError(null);
		setDraft({ ...draft, ...patch });
	};

	const threshold = parseThreshold(draft.finishedThreshold);
	const nudgeBudget = parseBudget(draft.nudgeBudget);
	const model = draft.model.trim();
	const isValid = threshold !== null && nudgeBudget !== null && model.length > 0;
	const isDirty =
		draft.enabled !== settings.enabled ||
		model !== settings.model ||
		threshold !== settings.finishedThreshold ||
		nudgeBudget !== settings.nudgeBudget ||
		draft.apiKey.trim().length > 0;

	const handleSave = async () => {
		if (!isValid) {
			setSaveError("Enter a model, a threshold between 0 and 1, and a budget of at least 1.");
			return;
		}
		setSaveError(null);
		try {
			await save({
				enabled: draft.enabled,
				model,
				finishedThreshold: threshold,
				nudgeBudget,
				...(draft.apiKey.trim().length > 0 ? { openRouterApiKey: draft.apiKey.trim() } : {}),
			});
		} catch (error) {
			setSaveError(error instanceof Error ? error.message : String(error));
		}
	};

	return (
		<div className="grid gap-3">
			<ToggleRow
				label="Nudge agents that stop mid-task"
				checked={draft.enabled}
				disabled={isSaving}
				onChange={(checked) => update({ enabled: checked })}
			/>

			<p className="text-text-secondary text-[13px] m-0">
				When an agent ends a turn reporting that work remains, Kanban asks a Jev decision model whether the task is
				actually finished. If it is not, the agent gets one more turn automatically, up to the budget below. Every
				nudge appears in the chat as an automatic note, never as a message from you.
			</p>

			<label className="grid gap-1 text-[13px] text-text-primary">
				<span>OpenRouter API key</span>
				<input
					type="password"
					value={draft.apiKey}
					disabled={isSaving}
					placeholder={
						settings.openRouterApiKeyConfigured ? "Already set — enter a new key to replace it" : "sk-or-…"
					}
					onChange={(event) => update({ apiKey: event.target.value })}
					className="rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-text-primary font-mono focus:border-border-focus focus:outline-none disabled:opacity-40"
				/>
				<span className="text-text-secondary text-[12px]">
					Stored in the runtime's settings file and never sent back to the browser. Falls back to the
					OPENROUTER_API_KEY environment variable.
				</span>
			</label>

			<label className="grid gap-1 text-[13px] text-text-primary">
				<span>Decision model</span>
				<input
					type="text"
					value={draft.model}
					disabled={isSaving}
					onChange={(event) => update({ model: event.target.value })}
					className="rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-text-primary font-mono focus:border-border-focus focus:outline-none disabled:opacity-40"
				/>
				<span className="text-text-secondary text-[12px]">
					<code className="font-mono">~typesafe/jev-latest</code> tracks the newest Jev release; pin{" "}
					<code className="font-mono">typesafe/jev-1.13</code> to keep a tuned threshold stable.
				</span>
			</label>

			<div className="grid gap-3 sm:grid-cols-2">
				<label className="grid gap-1 text-[13px] text-text-primary">
					<span>Finished threshold</span>
					<input
						type="number"
						min={0}
						max={1}
						step={0.05}
						value={draft.finishedThreshold}
						disabled={isSaving}
						onChange={(event) => update({ finishedThreshold: event.target.value })}
						className="rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-text-primary font-mono focus:border-border-focus focus:outline-none disabled:opacity-40"
					/>
					<span className="text-text-secondary text-[12px]">
						If the model says the task is at least this likely finished, Kanban stops. Lower it to stop sooner.
					</span>
				</label>

				<label className="grid gap-1 text-[13px] text-text-primary">
					<span>Nudges per task</span>
					<input
						type="number"
						min={1}
						step={1}
						value={draft.nudgeBudget}
						disabled={isSaving}
						onChange={(event) => update({ nudgeBudget: event.target.value })}
						className="rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-text-primary font-mono focus:border-border-focus focus:outline-none disabled:opacity-40"
					/>
					<span className="text-text-secondary text-[12px]">
						After this many automatic nudges the task waits for you, even if it still reports work left.
					</span>
				</label>
			</div>

			<div className="flex items-center justify-between">
				{saveError ? <p className="text-status-red text-[13px] m-0">{saveError}</p> : <span />}
				<Button size="sm" disabled={!isDirty || isSaving || !isValid} onClick={() => void handleSave()}>
					Save settings
				</Button>
			</div>
		</div>
	);
}

function ToggleRow({
	label,
	checked,
	disabled,
	onChange,
}: {
	label: string;
	checked: boolean;
	disabled: boolean;
	onChange: (checked: boolean) => void;
}): React.ReactElement {
	return (
		<div className="flex items-center gap-2">
			<RadixSwitch.Root
				checked={checked}
				disabled={disabled}
				onCheckedChange={onChange}
				className="relative h-5 w-9 rounded-full bg-surface-4 data-[state=checked]:bg-accent cursor-pointer disabled:opacity-40"
			>
				<RadixSwitch.Thumb className="block h-4 w-4 rounded-full bg-white shadow-sm transition-transform translate-x-0.5 data-[state=checked]:translate-x-[18px]" />
			</RadixSwitch.Root>
			<span className="text-[13px] text-text-primary">{label}</span>
		</div>
	);
}
