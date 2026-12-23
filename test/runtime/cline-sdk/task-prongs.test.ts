import { describe, expect, it } from "vitest";

import {
	appendForkProng,
	buildProngLabel,
	createInitialProng,
	prongPosition,
	prongsAfterPrune,
	resolveActiveProng,
	resolveTaskProngs,
	withProngSession,
} from "../../../src/cline-sdk/task-prongs";

describe("task-prongs", () => {
	it("starts a conversation with one unnamed prong", () => {
		const initial = createInitialProng(1000);

		expect(initial.number).toBe(1);
		expect(initial.parentId).toBeNull();
		expect(initial.forkedAtUserTurn).toBeNull();
		expect(initial.sessionId).toBe("");
	});

	it("numbers forks in creation order and remembers where they branched", () => {
		const initial = createInitialProng(1000);
		const second = appendForkProng({ prongs: [initial], parent: initial, forkedAtUserTurn: 2, label: "b", at: 1 });
		const third = appendForkProng({
			prongs: second.prongs,
			parent: second.prong,
			forkedAtUserTurn: 3,
			label: "c",
			at: 2,
		});

		expect(third.prongs.map((prong) => prong.number)).toEqual([1, 2, 3]);
		expect(third.prong.parentId).toBe(second.prong.id);
		expect(third.prong.forkedAtUserTurn).toBe(3);
	});

	it("resolves the active prong, falling back to the newest", () => {
		const initial = createInitialProng(1000);
		const forked = appendForkProng({ prongs: [initial], parent: initial, forkedAtUserTurn: 1, label: "b", at: 1 });

		expect(resolveActiveProng(null, forked.prongs)?.id).toBe(forked.prong.id);
		expect(resolveActiveProng({ activeProngId: initial.id } as never, forked.prongs)?.id).toBe(initial.id);
		expect(resolveActiveProng({ activeProngId: "gone" } as never, [])).toBeNull();
		expect(resolveTaskProngs(null)).toEqual([]);
	});

	it("reports a prong's position among the survivors", () => {
		const initial = createInitialProng(1000);
		const forked = appendForkProng({ prongs: [initial], parent: initial, forkedAtUserTurn: 1, label: "b", at: 1 });

		expect(prongPosition(forked.prongs, initial.id)).toBe(1);
		expect(prongPosition(forked.prongs, forked.prong.id)).toBe(2);
		expect(prongPosition(forked.prongs, null)).toBe(2);
	});

	it("points a prong at the session that now holds its history", () => {
		const initial = createInitialProng(1000);

		const stamped = withProngSession([initial], initial.id, "task-1-session");

		expect(stamped[0]?.sessionId).toBe("task-1-session");
		expect(initial.sessionId).toBe("");
	});

	it("keeps forks made before the pruned turn and drops the ones made at it", () => {
		const initial = createInitialProng(1000);
		const early = appendForkProng({ prongs: [initial], parent: initial, forkedAtUserTurn: 1, label: "early", at: 1 });
		const late = appendForkProng({
			prongs: early.prongs,
			parent: initial,
			forkedAtUserTurn: 3,
			label: "late",
			at: 2,
		});
		const grandchild = appendForkProng({
			prongs: late.prongs,
			parent: late.prong,
			forkedAtUserTurn: 4,
			label: "grandchild",
			at: 3,
		});

		// Pruning the third turn removes it and its tail, so the fork that copied that part goes —
		// and so does anything branched from that fork.
		const remaining = prongsAfterPrune({
			prongs: grandchild.prongs,
			activeProngId: initial.id,
			userTurn: 3,
		});

		expect(remaining.map((prong) => prong.label)).toEqual(["Initial conversation", "early"]);
	});

	it("keeps the pruned prong itself even when it was forked late", () => {
		const initial = createInitialProng(1000);
		const forked = appendForkProng({ prongs: [initial], parent: initial, forkedAtUserTurn: 4, label: "late", at: 1 });

		const remaining = prongsAfterPrune({
			prongs: forked.prongs,
			activeProngId: forked.prong.id,
			userTurn: 2,
		});

		expect(remaining.map((prong) => prong.id)).toEqual([initial.id, forked.prong.id]);
	});

	it("labels a fork from the turn it branched at", () => {
		expect(buildProngLabel("  fix   the parser  ")).toBe("fix the parser");
		expect(buildProngLabel("")).toBe("Forked at this message");
		expect(buildProngLabel("x".repeat(80))?.length).toBeLessThanOrEqual(48);
	});
});
