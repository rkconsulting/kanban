// The conversation graph of one task: its prongs.
//
// Pure list operations only — the service decides *when* a graph changes, this decides *what* the
// new graph is, so the rules (numbering, what a prune removes, which prong is next) can be tested
// without a runtime. A prong is identified by Kanban (`id`), never by an SDK session: every time a
// prong is opened its history is replayed into a new session, so `sessionId` is only a pointer to
// wherever that prong's transcript currently lives.
import type { RuntimeTaskProng, RuntimeTaskSessionSummary } from "../core/api-contract";

export const INITIAL_PRONG_LABEL = "Initial conversation";

let prongSequence = 0;

function createProngId(number: number, at: number): string {
	prongSequence += 1;
	return `prong-${number}-${at}-${prongSequence}`;
}

/** The graph a summary already knows, or none for a task that never started a session. */
export function resolveTaskProngs(summary: RuntimeTaskSessionSummary | null | undefined): RuntimeTaskProng[] {
	return summary?.prongs ? summary.prongs.map((prong) => ({ ...prong })) : [];
}

/**
 * The prong the user is looking at. An unnamed or unknown id falls back to the newest prong, which
 * is what a summary written before this field existed needs.
 */
export function resolveActiveProng(
	summary: RuntimeTaskSessionSummary | null | undefined,
	prongs: RuntimeTaskProng[],
): RuntimeTaskProng | null {
	const activeId = summary?.activeProngId ?? null;
	if (activeId) {
		const match = prongs.find((prong) => prong.id === activeId);
		if (match) {
			return match;
		}
	}
	return prongs.at(-1) ?? null;
}

/** 1-based position among the surviving prongs — what the switcher shows. */
export function prongPosition(prongs: RuntimeTaskProng[], prongId: string | null): number {
	if (!prongId) {
		return prongs.length;
	}
	const index = prongs.findIndex((prong) => prong.id === prongId);
	return index < 0 ? prongs.length : index + 1;
}

/** A conversation's first prong. Its session id is stamped when the session binds. */
export function createInitialProng(at: number): RuntimeTaskProng {
	return {
		id: createProngId(1, at),
		number: 1,
		parentId: null,
		forkedAtUserTurn: null,
		label: INITIAL_PRONG_LABEL,
		sessionId: "",
		createdAt: at,
	};
}

/**
 * Appends a fork. Numbers are creation order and are never reused, so they stay a stable way to
 * name a prong even after a prune has removed some of them.
 */
export function appendForkProng(input: {
	prongs: RuntimeTaskProng[];
	parent: RuntimeTaskProng;
	forkedAtUserTurn: number;
	label: string;
	at: number;
}): { prongs: RuntimeTaskProng[]; prong: RuntimeTaskProng } {
	const number = input.prongs.reduce((highest, prong) => Math.max(highest, prong.number), 0) + 1;
	const prong: RuntimeTaskProng = {
		id: createProngId(number, input.at),
		number,
		parentId: input.parent.id,
		forkedAtUserTurn: input.forkedAtUserTurn,
		label: input.label,
		sessionId: "",
		createdAt: input.at,
	};
	return { prongs: [...input.prongs, prong], prong };
}

/** Points a prong at the session that now holds its history. */
export function withProngSession(prongs: RuntimeTaskProng[], prongId: string, sessionId: string): RuntimeTaskProng[] {
	return prongs.map((prong) => (prong.id === prongId ? { ...prong, sessionId } : prong));
}

/**
 * What survives a prune.
 *
 * The pruned prong keeps everything before the removed turn. A fork that branched *earlier* never
 * contained the removed turns, so it is kept; a fork that branched at or after them does contain
 * them (or descends from one that does), so it goes with them.
 */
export function prongsAfterPrune(input: {
	prongs: RuntimeTaskProng[];
	activeProngId: string;
	userTurn: number;
}): RuntimeTaskProng[] {
	const dropped = new Set<string>();
	const ordered = [...input.prongs].sort((left, right) => left.number - right.number);
	for (const prong of ordered) {
		if (prong.id === input.activeProngId) {
			continue;
		}
		const parentDropped = prong.parentId !== null && dropped.has(prong.parentId);
		const forkedInsidePrunedTail =
			prong.parentId === input.activeProngId && (prong.forkedAtUserTurn ?? 0) >= input.userTurn;
		if (parentDropped || forkedInsidePrunedTail) {
			dropped.add(prong.id);
		}
	}
	return input.prongs.filter((prong) => !dropped.has(prong.id));
}

/** The neighbouring prong in one direction, or `null` at the ends of the list. */
export function pickAdjacentProng(
	prongs: RuntimeTaskProng[],
	activeProngId: string | null,
	direction: -1 | 1,
): RuntimeTaskProng | null {
	const position = prongPosition(prongs, activeProngId);
	const target = position - 1 + direction;
	if (target < 0 || target >= prongs.length) {
		return null;
	}
	return prongs[target] ?? null;
}

/** Human-facing description for the switcher's tooltip. */
export function describeProng(prong: RuntimeTaskProng): string {
	return prong.forkedAtUserTurn === null ? prong.label : `${prong.label} · forked at turn ${prong.forkedAtUserTurn}`;
}

/** A label from the forked turn itself, so the switcher can say what each prong is. */
export function buildProngLabel(text: string): string {
	const collapsed = text.replace(/\s+/g, " ").trim();
	if (collapsed.length === 0) {
		return "Forked at this message";
	}
	return collapsed.length <= 48 ? collapsed : `${collapsed.slice(0, 45)}…`;
}
