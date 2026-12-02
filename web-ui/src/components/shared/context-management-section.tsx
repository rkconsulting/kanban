// Context management settings for native Cline sessions.
// One aggressiveness knob drives the SDK's compaction threshold; the strategy and
// context-window fields are escape hatches for models whose window the catalog gets wrong.
import * as RadixSwitch from "@radix-ui/react-switch";
import { useEffect, useState } from "react";
import { NativeSelect } from "@/components/ui/native-select";
import type { RuntimeCompactAggressiveness, RuntimeCompactionStrategy } from "@/runtime/types";

const AUTO_COMPACT_SWITCH_ID = "runtime-settings-auto-compact";
const CONTEXT_WINDOW_INPUT_ID = "runtime-settings-context-window";

const AGGRESSIVENESS_OPTIONS: ReadonlyArray<{
	value: RuntimeCompactAggressiveness;
	label: string;
}> = [
	{ value: "conservative", label: "Conservative — compact only near the limit (Cline default)" },
	{ value: "balanced", label: "Balanced — summarize at 85% of the window (recommended)" },
	{ value: "aggressive", label: "Aggressive — summarize early, at 70% of the window" },
];

const AUTO_STRATEGY_VALUE = "auto";

const STRATEGY_OPTIONS: ReadonlyArray<{
	value: RuntimeCompactionStrategy | typeof AUTO_STRATEGY_VALUE;
	label: string;
}> = [
	{ value: AUTO_STRATEGY_VALUE, label: "Auto — follow the aggressiveness preset" },
	{ value: "agentic", label: "Agentic — model-written summary, highest fidelity" },
	{ value: "basic", label: "Basic — truncate old tool output, no extra model call" },
];

export interface ContextManagementSectionProps {
	autoCompactEnabled: boolean;
	onAutoCompactEnabledChange: (enabled: boolean) => void;
	compactAggressiveness: RuntimeCompactAggressiveness;
	onCompactAggressivenessChange: (aggressiveness: RuntimeCompactAggressiveness) => void;
	compactionStrategy: RuntimeCompactionStrategy | null;
	onCompactionStrategyChange: (strategy: RuntimeCompactionStrategy | null) => void;
	contextWindowOverride: number | null;
	onContextWindowOverrideChange: (contextWindow: number | null) => void;
	disabled: boolean;
}

function readOverrideDraft(contextWindowOverride: number | null): string {
	return contextWindowOverride === null ? "" : String(contextWindowOverride);
}

export function ContextManagementSection({
	autoCompactEnabled,
	onAutoCompactEnabledChange,
	compactAggressiveness,
	onCompactAggressivenessChange,
	compactionStrategy,
	onCompactionStrategyChange,
	contextWindowOverride,
	onContextWindowOverrideChange,
	disabled,
}: ContextManagementSectionProps): React.ReactElement {
	const [contextWindowDraft, setContextWindowDraft] = useState(() => readOverrideDraft(contextWindowOverride));

	// Keep the draft in sync when the persisted value changes underneath us (dialog reopen/reset).
	useEffect(() => {
		setContextWindowDraft(readOverrideDraft(contextWindowOverride));
	}, [contextWindowOverride]);

	const trimmedDraft = contextWindowDraft.trim();
	const parsedDraft = Number.parseInt(trimmedDraft, 10);
	const isDraftInvalid = trimmedDraft.length > 0 && (!Number.isFinite(parsedDraft) || parsedDraft <= 0);

	const handleContextWindowChange = (nextValue: string) => {
		setContextWindowDraft(nextValue);
		const trimmed = nextValue.trim();
		if (trimmed.length === 0) {
			onContextWindowOverrideChange(null);
			return;
		}
		const parsed = Number.parseInt(trimmed, 10);
		if (Number.isFinite(parsed) && parsed > 0) {
			onContextWindowOverrideChange(parsed);
		}
	};

	return (
		<>
			<div className="flex items-center gap-2">
				<RadixSwitch.Root
					id={AUTO_COMPACT_SWITCH_ID}
					checked={autoCompactEnabled}
					disabled={disabled}
					onCheckedChange={onAutoCompactEnabledChange}
					className="relative h-5 w-9 rounded-full bg-surface-4 data-[state=checked]:bg-accent cursor-pointer disabled:opacity-40"
				>
					<RadixSwitch.Thumb className="block h-4 w-4 rounded-full bg-white shadow-sm transition-transform translate-x-0.5 data-[state=checked]:translate-x-[18px]" />
				</RadixSwitch.Root>
				<label htmlFor={AUTO_COMPACT_SWITCH_ID} className="text-[13px] text-text-primary cursor-pointer">
					Compact context before the model limit is reached
				</label>
			</div>
			<p className="text-text-secondary text-[13px] ml-11 mt-1 mb-0">
				Long conversations are summarized automatically so a task can keep going instead of failing with a provider
				error.
			</p>

			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary mt-4 mb-2">
				Aggressiveness
			</h6>
			<NativeSelect
				value={compactAggressiveness}
				onChange={(event) => onCompactAggressivenessChange(event.target.value as RuntimeCompactAggressiveness)}
				disabled={disabled || !autoCompactEnabled}
				fill
				aria-label="Compaction aggressiveness"
			>
				{AGGRESSIVENESS_OPTIONS.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</NativeSelect>

			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary mt-4 mb-2">Strategy</h6>
			<NativeSelect
				value={compactionStrategy ?? AUTO_STRATEGY_VALUE}
				onChange={(event) => {
					const nextValue = event.target.value;
					onCompactionStrategyChange(
						nextValue === AUTO_STRATEGY_VALUE ? null : (nextValue as RuntimeCompactionStrategy),
					);
				}}
				disabled={disabled || !autoCompactEnabled}
				fill
				aria-label="Compaction strategy"
			>
				{STRATEGY_OPTIONS.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</NativeSelect>

			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary mt-4 mb-2">
				Context window override
			</h6>
			<label htmlFor={CONTEXT_WINDOW_INPUT_ID} className="text-text-secondary text-[13px] block mb-2">
				Tokens. Leave empty to use the window reported by the model catalog.
			</label>
			<input
				id={CONTEXT_WINDOW_INPUT_ID}
				value={contextWindowDraft}
				onChange={(event) => handleContextWindowChange(event.target.value)}
				disabled={disabled}
				inputMode="numeric"
				placeholder="e.g. 200000"
				aria-invalid={isDraftInvalid}
				className="h-8 w-[200px] rounded-md border border-border-bright bg-surface-2 px-2 text-[13px] text-text-primary placeholder:text-text-tertiary focus:border-border-focus focus:outline-none disabled:opacity-40"
			/>
			{isDraftInvalid ? (
				<p className="text-status-orange text-[13px] mt-1 mb-0">
					Enter a whole number of tokens, or leave it empty.
				</p>
			) : null}
		</>
	);
}
