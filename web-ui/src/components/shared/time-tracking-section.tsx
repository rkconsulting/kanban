// Time-tracking settings: what is tracked automatically, and the two report templates.
//
// Machine-wide, like the memory prompts: one file describes how this install tracks time, and a
// report's own language is stored with the report it produced.
import * as RadixSwitch from "@radix-ui/react-switch";
import { useEffect, useState } from "react";

import { showAppToast } from "@/components/app-toaster";
import { Button } from "@/components/ui/button";
import { fetchTimeTrackingSettings, saveTimeTrackingSettings } from "@/runtime/time-tracking-query";
import type { RuntimeTimeTrackingSettings } from "@/runtime/types";

interface DraftSettings {
	enabled: boolean;
	trackUserTime: boolean;
	measureBeforeTaskTime: boolean;
	inferBetweenFocus: boolean;
	judgeFocusGaps: boolean;
	language: "en" | "de";
	style: string;
	format: string;
	prompts: { en: string; de: string };
}

function toDraft(settings: RuntimeTimeTrackingSettings): DraftSettings {
	return {
		enabled: settings.enabled,
		trackUserTime: settings.trackUserTime,
		measureBeforeTaskTime: settings.measureBeforeTaskTime,
		inferBetweenFocus: settings.inferBetweenFocus,
		judgeFocusGaps: settings.judgeFocusGaps,
		language: settings.language,
		style: settings.style,
		format: settings.format,
		prompts: { en: settings.summaryPrompt.en, de: settings.summaryPrompt.de },
	};
}

function ToggleRow({
	label,
	hint,
	checked,
	onCheckedChange,
}: {
	label: string;
	hint: string;
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
}): React.ReactElement {
	return (
		<div className="flex items-start justify-between gap-3">
			<div className="min-w-0">
				<div className="text-[13px] text-text-primary">{label}</div>
				<div className="text-[11px] text-text-tertiary">{hint}</div>
			</div>
			<RadixSwitch.Root
				checked={checked}
				onCheckedChange={onCheckedChange}
				className="relative h-5 w-9 shrink-0 rounded-full bg-surface-4 data-[state=checked]:bg-accent"
				aria-label={label}
			>
				<RadixSwitch.Thumb className="block h-4 w-4 translate-x-0.5 rounded-full bg-text-primary transition-transform data-[state=checked]:translate-x-[18px]" />
			</RadixSwitch.Root>
		</div>
	);
}

export function TimeTrackingSection(): React.ReactElement {
	const [settings, setSettings] = useState<RuntimeTimeTrackingSettings | null>(null);
	const [draft, setDraft] = useState<DraftSettings | null>(null);
	const [isSaving, setIsSaving] = useState(false);

	useEffect(() => {
		let cancelled = false;
		void fetchTimeTrackingSettings()
			.then((next) => {
				if (!cancelled) {
					setSettings(next);
					setDraft(toDraft(next));
				}
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, []);

	if (!draft || !settings) {
		return <div className="text-[12px] text-text-tertiary">Loading…</div>;
	}

	const update = (patch: Partial<DraftSettings>) => setDraft({ ...draft, ...patch });

	const save = async () => {
		setIsSaving(true);
		try {
			const next = await saveTimeTrackingSettings({
				enabled: draft.enabled,
				trackUserTime: draft.trackUserTime,
				measureBeforeTaskTime: draft.measureBeforeTaskTime,
				inferBetweenFocus: draft.inferBetweenFocus,
				judgeFocusGaps: draft.judgeFocusGaps,
				language: draft.language,
				style: draft.style,
				format: draft.format,
				summaryPrompt: draft.prompts,
			});
			setSettings(next);
			setDraft(toDraft(next));
			showAppToast({ intent: "success", message: "Time-tracking settings saved." });
		} catch (error) {
			showAppToast({ intent: "danger", message: error instanceof Error ? error.message : String(error) });
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-col gap-3">
				<ToggleRow
					label="Track time on tasks"
					hint="Agent working time and the time a task sits focused in front of you."
					checked={draft.enabled}
					onCheckedChange={(checked) => update({ enabled: checked })}
				/>
				<ToggleRow
					label="Count focused time"
					hint="While a task's transcript viewer is open and the tab is visible — window focus is not required."
					checked={draft.trackUserTime}
					onCheckedChange={(checked) => update({ trackUserTime: checked })}
				/>
				<ToggleRow
					label="Infer time between visits"
					hint="Gaps of 2 min – 4 h between two visits to the task count as an estimate, never as measured time."
					checked={draft.inferBetweenFocus}
					onCheckedChange={(checked) => update({ inferBetweenFocus: checked })}
				/>
				<ToggleRow
					label="Let Jev judge those gaps"
					hint="Asks the decisions provider once per gap; it may only reject a gap, never admit one."
					checked={draft.judgeFocusGaps}
					onCheckedChange={(checked) => update({ judgeFocusGaps: checked })}
				/>
				<ToggleRow
					label="Count time in the new-task dialog"
					hint="Creating a card in the dialog is already work on it; that time is added to the card."
					checked={draft.measureBeforeTaskTime}
					onCheckedChange={(checked) => update({ measureBeforeTaskTime: checked })}
				/>
			</div>

			<div className="flex flex-wrap items-end gap-3">
				<label className="flex flex-col gap-1 text-[11px] text-text-tertiary">
					Default report language
					<select
						className="h-7 rounded-sm border border-border bg-surface-2 px-1.5 text-[12px] text-text-primary"
						value={draft.language}
						onChange={(event) => update({ language: event.target.value === "de" ? "de" : "en" })}
					>
						<option value="en">English</option>
						<option value="de">Deutsch</option>
					</select>
				</label>
				<label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-text-tertiary">
					Style
					<input
						className="h-7 rounded-sm border border-border bg-surface-2 px-1.5 text-[12px] text-text-primary"
						value={draft.style}
						onChange={(event) => update({ style: event.target.value })}
					/>
				</label>
				<label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-text-tertiary">
					Number format
					<input
						className="h-7 rounded-sm border border-border bg-surface-2 px-1.5 text-[12px] text-text-primary"
						value={draft.format}
						onChange={(event) => update({ format: event.target.value })}
					/>
				</label>
			</div>

			{(["en", "de"] as const).map((language) => (
				<label key={language} className="flex flex-col gap-1 text-[11px] text-text-tertiary">
					<span className="flex items-center justify-between gap-2">
						<span>{language === "de" ? "German report prompt" : "English report prompt"}</span>
						<button
							type="button"
							className="text-[11px] text-text-secondary underline decoration-dotted"
							onClick={() =>
								update({ prompts: { ...draft.prompts, [language]: settings.summaryPromptDefault[language] } })
							}
						>
							Reset to default
						</button>
					</span>
					<textarea
						className="min-h-32 rounded-sm border border-border bg-surface-2 p-2 font-mono text-[11px] leading-relaxed text-text-primary"
						value={draft.prompts[language]}
						onChange={(event) => update({ prompts: { ...draft.prompts, [language]: event.target.value } })}
					/>
				</label>
			))}
			<div className="text-[11px] text-text-tertiary">
				Tokens:{" "}
				{
					"{{language}} {{style}} {{format}} {{task_title}} {{task_prompt}} {{commits}} {{files}} {{time_tracking}} {{manual_positions}} {{reading_estimate}}"
				}
			</div>

			<div className="flex justify-end">
				<Button size="sm" variant="primary" disabled={isSaving} onClick={() => void save()}>
					{isSaving ? "Saving…" : "Save time tracking"}
				</Button>
			</div>
		</div>
	);
}
