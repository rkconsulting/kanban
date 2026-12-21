// Re-pointing a shorthand is a destructive decision: `CBM` names one project for
// every agent on this machine, so moving it has to be confirmed by the user and
// never happens silently (the store refuses it without `force`).
import { Button } from "@/components/ui/button";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogBody,
	AlertDialogCancel,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/dialog";

export interface ShorthandConflict {
	shorthand: string;
	previousProject: string;
	projectName: string;
}

export function GlobalMemoryShorthandConflictDialog({
	conflict,
	onCancel,
	onConfirm,
}: {
	conflict: ShorthandConflict | null;
	onCancel: () => void;
	onConfirm: () => void;
}): React.ReactElement {
	return (
		<AlertDialog open={conflict !== null} onOpenChange={(open) => (open ? undefined : onCancel())}>
			<AlertDialogHeader>
				<AlertDialogTitle>Re-point {conflict?.shorthand ?? "this shorthand"}?</AlertDialogTitle>
			</AlertDialogHeader>
			<AlertDialogBody>
				<AlertDialogDescription>
					{conflict?.shorthand} already names {conflict?.previousProject}. Re-pointing it changes what every agent
					on this machine resolves {conflict?.shorthand} to, so {conflict?.previousProject} loses it.
				</AlertDialogDescription>
			</AlertDialogBody>
			<AlertDialogFooter>
				<AlertDialogCancel asChild>
					<Button size="sm">Cancel</Button>
				</AlertDialogCancel>
				<AlertDialogAction asChild>
					<Button size="sm" variant="danger" onClick={onConfirm}>
						Re-point to {conflict?.projectName ?? "this project"}
					</Button>
				</AlertDialogAction>
			</AlertDialogFooter>
		</AlertDialog>
	);
}
