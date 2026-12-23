// The one place the app says "something needs you, and it is not in this project".
//
// It renders derived state only: the rows come from `collectTaskAttentionItems` over the session
// summaries the socket already delivers for every project, so opening the popover costs no request
// and no board read. A project whose card titles are not loaded (i.e. every project but the open
// one) still renders its guard/failure line — the jump is what reveals the card.
import * as RadixPopover from "@radix-ui/react-popover";
import { Bell } from "lucide-react";
import { useState } from "react";
import { cn } from "@/components/ui/cn";
import type { TaskAttentionItem, TaskAttentionKind } from "@/utils/cross-project-attention";

export interface AttentionIndicatorProps {
	items: TaskAttentionItem[];
	onOpenItem: (item: TaskAttentionItem) => void;
}

// Enough to triage without turning the popover into a second board.
const MAX_VISIBLE_ITEMS = 8;

const DOT_CLASS: Record<TaskAttentionKind, string> = {
	guard: "bg-status-orange",
	failed: "bg-status-red",
	queued: "bg-status-blue",
};

function buildIndicatorLabel(count: number): string {
	return `${count} task${count === 1 ? "" : "s"} need${count === 1 ? "s" : ""} attention`;
}

export function AttentionIndicator({ items, onOpenItem }: AttentionIndicatorProps): React.ReactElement | null {
	const [open, setOpen] = useState(false);
	if (items.length === 0) {
		return null;
	}
	const visibleItems = items.slice(0, MAX_VISIBLE_ITEMS);
	const hiddenCount = items.length - visibleItems.length;
	return (
		<RadixPopover.Root open={open} onOpenChange={setOpen}>
			<RadixPopover.Trigger asChild>
				<button
					type="button"
					aria-label={buildIndicatorLabel(items.length)}
					title={buildIndicatorLabel(items.length)}
					data-testid="attention-indicator"
					className="relative inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-1.5 text-text-secondary hover:bg-surface-3 hover:text-text-primary"
				>
					<Bell size={16} />
					<span className="rounded-sm bg-status-orange/20 px-1 text-[11px] font-medium text-status-orange">
						{items.length > 9 ? "9+" : items.length}
					</span>
				</button>
			</RadixPopover.Trigger>
			<RadixPopover.Portal>
				<RadixPopover.Content
					side="bottom"
					align="end"
					sideOffset={6}
					className="z-50 w-[340px] rounded-md border border-border bg-surface-2 p-1 shadow-lg"
					style={{ animation: "kb-tooltip-show 100ms ease" }}
				>
					<p className="m-0 px-2 py-1.5 text-[11px] tracking-wide text-text-tertiary uppercase">Needs attention</p>
					<ul className="m-0 list-none p-0">
						{visibleItems.map((item) => (
							<li key={item.id}>
								<button
									type="button"
									data-testid="attention-item"
									onClick={() => {
										setOpen(false);
										onOpenItem(item);
									}}
									className="w-full rounded px-2 py-1.5 text-left hover:bg-surface-3"
								>
									<span className="flex items-center gap-1.5">
										<span
											className={cn("size-1.5 shrink-0 rounded-full", DOT_CLASS[item.kind])}
											aria-hidden="true"
										/>
										<span className="truncate text-[12px] text-text-secondary">{item.projectName}</span>
										{item.taskTitle ? (
											<span className="truncate text-[12px] text-text-tertiary">· {item.taskTitle}</span>
										) : null}
									</span>
									<span className="mt-0.5 block text-[13px] leading-snug text-text-primary">
										{item.message}
									</span>
								</button>
							</li>
						))}
					</ul>
					{hiddenCount > 0 ? (
						<p className="m-0 px-2 py-1 text-[11px] text-text-tertiary">+{hiddenCount} more</p>
					) : null}
				</RadixPopover.Content>
			</RadixPopover.Portal>
		</RadixPopover.Root>
	);
}
