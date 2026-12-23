// The transcript cache's budget, as one control in Settings → Appearance.
//
// It is a browser preference, not runtime config: the cache lives in the browser, so the number that
// bounds it does too. A preset list keeps the value inside the range the cache clamps to anyway.
import * as RadixSelect from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import type { ReactElement } from "react";

/** Every budget the control offers, in MB — all inside the range the cache clamps to. */
export const TRANSCRIPT_CACHE_BUDGET_OPTIONS_MB = [16, 32, 64, 128, 256];

interface TranscriptCacheBudgetFieldProps {
	budgetMb: number;
	disabled: boolean;
	onBudgetChange: (budgetMb: number) => void;
}

export function TranscriptCacheBudgetField({
	budgetMb,
	disabled,
	onBudgetChange,
}: TranscriptCacheBudgetFieldProps): ReactElement {
	return (
		<>
			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0 mb-2">
				Transcript cache
			</h6>
			<div className="min-w-0 w-1/2 max-w-full">
				<RadixSelect.Root
					value={String(budgetMb)}
					disabled={disabled}
					onValueChange={(value) => onBudgetChange(Number.parseInt(value, 10))}
				>
					<RadixSelect.Trigger
						className="flex h-9 w-full cursor-pointer items-center justify-between rounded-md border border-border-bright bg-surface-2 px-3 text-[13px] text-text-primary outline-none hover:bg-surface-3 focus:border-border-focus disabled:cursor-default disabled:opacity-40"
						aria-label="Transcript cache budget"
					>
						<RadixSelect.Value />
						<RadixSelect.Icon>
							<ChevronDown size={14} className="text-text-tertiary" />
						</RadixSelect.Icon>
					</RadixSelect.Trigger>
					<RadixSelect.Portal>
						<RadixSelect.Content
							className="z-50 max-h-72 w-(--radix-select-trigger-width) overflow-auto rounded-lg border border-border bg-surface-1 p-1 shadow-xl"
							position="popper"
							sideOffset={4}
						>
							<RadixSelect.Viewport>
								{TRANSCRIPT_CACHE_BUDGET_OPTIONS_MB.map((value) => (
									<RadixSelect.Item
										key={value}
										value={String(value)}
										className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-text-secondary outline-none data-highlighted:bg-surface-3 data-highlighted:text-text-primary data-[state=checked]:text-text-primary"
									>
										<RadixSelect.ItemText>{`${value} MB`}</RadixSelect.ItemText>
										<RadixSelect.ItemIndicator className="ml-auto">
											<Check size={14} className="text-accent-2" />
										</RadixSelect.ItemIndicator>
									</RadixSelect.Item>
								))}
							</RadixSelect.Viewport>
						</RadixSelect.Content>
					</RadixSelect.Portal>
				</RadixSelect.Root>
			</div>
			<p className="text-text-secondary text-[13px] mt-2 mb-0">
				How much transcript text the browser keeps for tasks you have already opened. A task you go back to is shown
				from that memory instead of being read again, and the task on screen is never evicted. A clear or a changed
				conversation always re-reads.
			</p>
		</>
	);
}
