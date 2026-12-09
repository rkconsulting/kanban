// Auto-continue settings: nudge an agent that stopped mid-task instead of finishing.
//
// The decision is made runtime-side (`evaluateAutoContinue`) because tier 1 calls a decision model
// with an API key, and that key never leaves the runtime — this panel can only tell you whether one
// is already configured, never read it back.

import * as RadixSwitch from "@radix-ui/react-switch";
import type { RuntimeAutoContinueDecisionsProvider } from "@runtime-contract";
import { useEffect, useState } from "react";

import { AutoContinueHealth } from "@/components/shared/auto-continue-health";
import { AutoContinueProviderFields, defaultModelForProvider } from "@/components/shared/auto-continue-provider-fields";
import { Button } from "@/components/ui/button";
import { useAutoContinueSettings } from "@/hooks/use-auto-continue-settings";

export interface AutoContinueSectionProps {
	workspaceId: string | null;
}

interface DraftSettings {
	enabled: boolean;
	judgeConfirmationEnabled: boolean;
	provider: RuntimeAutoContinueDecisionsProvider;
	openRouterApiKey: string;
	typeSafeApiKey: string;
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
	/** Bumped after a save so the activity block re-reads the summaries. */
	const [healthRefreshKey, setHealthRefreshKey] = useState(0);

	// Re-seed the draft whenever the persisted settings land, so the panel always reflects disk.
	useEffect(() => {
		if (!settings) {
			setDraft(null);
			return;
		}
		setDraft({
			enabled: settings.enabled,
			judgeConfirmationEnabled: settings.judgeConfirmationEnabled,
			provider: settings.provider,
			openRouterApiKey: "",
			typeSafeApiKey: "",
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
		draft.judgeConfirmationEnabled !== settings.judgeConfirmationEnabled ||
		draft.provider !== settings.provider ||
		model !== settings.model ||
		threshold !== settings.finishedThreshold ||
		nudgeBudget !== settings.nudgeBudget ||
		draft.openRouterApiKey.trim().length > 0 ||
		draft.typeSafeApiKey.trim().length > 0;

	const handleProviderChange = (nextProvider: RuntimeAutoContinueDecisionsProvider) => {
		const currentModel = draft.model.trim();
		// Keep the field in step when it still holds the previous provider's default; a custom model
		// is left alone and the runtime normalizes it into the new provider's scheme on save.
		const nextModel =
			currentModel === "" || currentModel === defaultModelForProvider(draft.provider)
				? defaultModelForProvider(nextProvider)
				: draft.model;
		update({ provider: nextProvider, model: nextModel });
	};

	const handleSave = async () => {
		if (!isValid) {
			setSaveError("Enter a model, a threshold between 0 and 1, and a budget of at least 1.");
			return;
		}
		setSaveError(null);
		try {
			await save({
				enabled: draft.enabled,
				judgeConfirmationEnabled: draft.judgeConfirmationEnabled,
				provider: draft.provider,
				model,
				finishedThreshold: threshold,
				nudgeBudget,
				...(draft.openRouterApiKey.trim().length > 0 ? { openRouterApiKey: draft.openRouterApiKey.trim() } : {}),
				...(draft.typeSafeApiKey.trim().length > 0 ? { typeSafeApiKey: draft.typeSafeApiKey.trim() } : {}),
			});
			setHealthRefreshKey((current) => current + 1);
		} catch (error) {
			setSaveError(error instanceof Error ? error.message : String(error));
		}
	};

	const presets = [
		{ label: "Cautious 0.5", value: 0.5 },
		{ label: "Balanced 0.7", value: 0.7 },
		{ label: "Eager 0.9", value: 0.9 },
	];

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

			<ToggleRow
				label="Ask the judge before nudging"
				checked={draft.judgeConfirmationEnabled}
				disabled={isSaving}
				onChange={(checked) => update({ judgeConfirmationEnabled: checked })}
			/>
			<p className="text-text-secondary text-[13px] m-0">
				Off means the agent&apos;s own report is the only gate. Use it when the judge cannot be reached: the
				decision model failing closed would otherwise stop every nudge.
			</p>

			<AutoContinueProviderFields
				provider={draft.provider}
				model={draft.model}
				openRouterApiKey={draft.openRouterApiKey}
				typeSafeApiKey={draft.typeSafeApiKey}
				openRouterApiKeyConfigured={settings.openRouterApiKeyConfigured}
				openRouterApiKeyShared={settings.openRouterApiKeyShared}
				typeSafeApiKeyConfigured={settings.typeSafeApiKeyConfigured}
				disabled={isSaving}
				onProviderChange={handleProviderChange}
				onModelChange={(nextModel) => update({ model: nextModel })}
				onOpenRouterApiKeyChange={(apiKey) => update({ openRouterApiKey: apiKey })}
				onTypeSafeApiKeyChange={(apiKey) => update({ typeSafeApiKey: apiKey })}
			/>

			<div className="grid gap-3 sm:grid-cols-2">
				<label className="grid gap-1 text-[13px] text-text-primary">
					<span>Stop only when P(finished) is at least</span>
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
						Higher means more nudges (Kanban must be more confident the task is finished to stop); lower means
						fewer.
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

			<div className="flex flex-wrap items-center gap-2">
				{presets.map((preset) => (
					<Button
						key={preset.value}
						size="xs"
						variant={threshold === preset.value ? "subtle" : "default"}
						disabled={isSaving}
						onClick={() => update({ finishedThreshold: String(preset.value) })}
					>
						{preset.label}
					</Button>
				))}
			</div>

			<div className="flex items-center justify-between">
				{saveError ? <p className="text-status-red text-[13px] m-0">{saveError}</p> : <span />}
				<Button size="sm" disabled={!isDirty || isSaving || !isValid} onClick={() => void handleSave()}>
					Save settings
				</Button>
			</div>

			<AutoContinueHealth workspaceId={workspaceId} refreshKey={healthRefreshKey} />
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
