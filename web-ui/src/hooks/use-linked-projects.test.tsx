// A closed dialog is the normal state of this panel: it is mounted for the whole session and only
// queries while the user has it open, so "nothing loaded yet" is what the hook answers almost all
// of the time. That answer has to be one array for the lifetime of the panel, because the dialog
// seeds its draft selection from it in an effect — a fresh `[]` per render re-runs that effect
// forever, which pins the main thread and starves every low-priority update in the app (the board
// hydration transition then never commits and the content area spins for good).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useLinkedProjects } from "@/hooks/use-linked-projects";

interface Snapshot {
	linkedProjects: unknown;
	availableProjects: unknown;
}

function Probe({ workspaceId, onRender }: { workspaceId: string | null; onRender: (snapshot: Snapshot) => void }) {
	const { linkedProjects, availableProjects } = useLinkedProjects(workspaceId, false);
	onRender({ linkedProjects, availableProjects });
	return null;
}

describe("useLinkedProjects", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
	});

	it("answers a disabled query with one stable empty list", () => {
		const snapshots: Snapshot[] = [];
		const onRender = (snapshot: Snapshot) => {
			snapshots.push(snapshot);
		};

		act(() => {
			root.render(<Probe workspaceId={null} onRender={onRender} />);
		});
		act(() => {
			root.render(<Probe workspaceId="ws-app" onRender={onRender} />);
		});

		const first = snapshots[0];
		const last = snapshots[snapshots.length - 1];
		expect(snapshots.length).toBeGreaterThan(1);
		expect(first?.linkedProjects).toEqual([]);
		expect(last?.linkedProjects).toBe(first?.linkedProjects);
		expect(last?.availableProjects).toBe(first?.availableProjects);
	});
});
