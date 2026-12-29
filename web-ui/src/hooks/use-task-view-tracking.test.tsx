import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recordTaskViewTime } from "@/runtime/time-tracking-query";
import { useTaskViewTracking, VIEW_TRACKING_SEND_INTERVAL_MS, VIEW_TRACKING_TICK_MS } from "./use-task-view-tracking";

vi.mock("@/runtime/time-tracking-query", () => ({
	recordTaskViewTime: vi.fn(async () => ({ ok: true, timeFocussedMs: 0 })),
}));

const recordTaskViewTimeMock = vi.mocked(recordTaskViewTime);

function Harness({ taskId }: { taskId: string | null }): ReactElement {
	useTaskViewTracking({ workspaceId: "ws", taskId, enabled: true });
	return <div />;
}

let container: HTMLDivElement;
let root: Root;

function mount(taskId: string | null) {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	act(() => {
		root.render(<Harness taskId={taskId} />);
	});
}

function unmount() {
	act(() => {
		root.unmount();
	});
	container.remove();
}

function setVisibility(state: "visible" | "hidden") {
	Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
}

describe("useTaskViewTracking", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		setVisibility("visible");
		vi.spyOn(document, "hasFocus").mockReturnValue(true);
		recordTaskViewTimeMock.mockClear();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("sends the focused time once a flush interval has accumulated", () => {
		mount("task-a");
		for (let tick = 0; tick < 4; tick += 1) {
			act(() => vi.advanceTimersByTime(VIEW_TRACKING_TICK_MS));
		}
		expect(recordTaskViewTimeMock).toHaveBeenCalledWith(
			"ws",
			expect.objectContaining({
				taskId: "task-a",
				deltaMs: VIEW_TRACKING_SEND_INTERVAL_MS,
				sessionId: expect.any(String),
			}),
		);
		unmount();
	});

	it("counts nothing while the tab is hidden", () => {
		mount("task-a");
		setVisibility("hidden");
		for (let tick = 0; tick < 8; tick += 1) {
			act(() => vi.advanceTimersByTime(VIEW_TRACKING_TICK_MS));
		}
		expect(recordTaskViewTimeMock).not.toHaveBeenCalled();
		setVisibility("visible");
		unmount();
	});

	it("keeps counting while the window is defocused but the viewer is open", () => {
		// OS focus is not the condition: the transcript viewer is on screen, so the time counts.
		mount("task-a");
		vi.mocked(document.hasFocus).mockReturnValue(false);
		for (let tick = 0; tick < 5; tick += 1) {
			act(() => vi.advanceTimersByTime(VIEW_TRACKING_TICK_MS));
		}
		expect(recordTaskViewTimeMock).toHaveBeenCalled();
		unmount();
	});

	it("drops a sleep-sized gap instead of booking it", () => {
		mount("task-a");
		act(() => vi.advanceTimersByTime(VIEW_TRACKING_TICK_MS));
		// The machine slept: the clock jumped two hours while no timer could run, so the next tick
		// sees a gap far past the plausible window and credits nothing.
		vi.setSystemTime(2 * 60 * 60 * 1000);
		act(() => vi.advanceTimersByTime(1));
		expect(recordTaskViewTimeMock).not.toHaveBeenCalled();
		unmount();
	});

	it("does nothing when no card is open", () => {
		mount(null);
		for (let tick = 0; tick < 8; tick += 1) {
			act(() => vi.advanceTimersByTime(VIEW_TRACKING_TICK_MS));
		}
		expect(recordTaskViewTimeMock).not.toHaveBeenCalled();
		unmount();
	});

	it("flushes on unmount so the last minute is kept", () => {
		mount("task-a");
		act(() => vi.advanceTimersByTime(VIEW_TRACKING_TICK_MS));
		act(() => vi.advanceTimersByTime(VIEW_TRACKING_TICK_MS));
		unmount();
		expect(recordTaskViewTimeMock).toHaveBeenCalledWith(
			"ws",
			expect.objectContaining({
				taskId: "task-a",
				deltaMs: 2 * VIEW_TRACKING_TICK_MS,
				flush: true,
			}),
		);
	});
});
