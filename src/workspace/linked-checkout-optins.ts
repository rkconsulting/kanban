// Per-task opt-in for project-declared linked repositories.
//
// Declaring a sibling repo in `<repo>/.kanban/config.json` says "this project often needs
// that one". A task still has to opt in by label before Kanban creates a checkout for it,
// which keeps the grant surface per task instead of per project.
//
// Stored outside the repo (`~/.cline/kanban/task-linked-checkouts/<taskId>.json`) because
// it is local task state, not something to commit.
import { readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { lockedFileSystem } from "../fs/locked-file-system";
import { MAX_LINKED_CHECKOUT_LABEL_LENGTH, normalizeLinkedCheckoutLabel } from "./linked-checkout-paths";
import { KANBAN_RUNTIME_HOME_DIR_NAME, normalizeTaskIdForWorktreePath } from "./task-worktree-path";

const LINKED_CHECKOUT_OPTINS_DIR_NAME = "task-linked-checkouts";
const LINKED_CHECKOUT_OPTINS_FILE_SUFFIX = ".json";
export const MAX_LINKED_CHECKOUT_OPTINS = 8;

interface LinkedCheckoutOptInRecord {
	taskId: string;
	labels: string[];
	savedAt: number;
}

export function getLinkedCheckoutOptInsDirPath(): string {
	return join(homedir(), KANBAN_RUNTIME_HOME_DIR_NAME, LINKED_CHECKOUT_OPTINS_DIR_NAME);
}

function getLinkedCheckoutOptInsPath(taskId: string): string {
	return join(
		getLinkedCheckoutOptInsDirPath(),
		`${normalizeTaskIdForWorktreePath(taskId)}${LINKED_CHECKOUT_OPTINS_FILE_SUFFIX}`,
	);
}

export function normalizeLinkedCheckoutLabels(raw: unknown): string[] {
	if (!Array.isArray(raw)) {
		return [];
	}
	const labels: string[] = [];
	for (const entry of raw) {
		const label = typeof entry === "string" ? normalizeLinkedCheckoutLabel(entry) : null;
		if (!label || label.length > MAX_LINKED_CHECKOUT_LABEL_LENGTH || labels.includes(label)) {
			continue;
		}
		labels.push(label);
		if (labels.length >= MAX_LINKED_CHECKOUT_OPTINS) {
			break;
		}
	}
	return labels;
}

function parseOptInRecord(value: unknown): LinkedCheckoutOptInRecord | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return null;
	}
	const record = value as Record<string, unknown>;
	const taskId = typeof record.taskId === "string" ? record.taskId.trim() : "";
	if (!taskId) {
		return null;
	}
	const savedAt = typeof record.savedAt === "number" && Number.isFinite(record.savedAt) ? record.savedAt : 0;
	return { taskId, labels: normalizeLinkedCheckoutLabels(record.labels), savedAt };
}

/** Enabled labels for a task. Unreadable/malformed state reads as "nothing enabled". */
export async function readLinkedCheckoutOptIns(taskId: string): Promise<string[]> {
	try {
		const raw = await readFile(getLinkedCheckoutOptInsPath(taskId), "utf8");
		return parseOptInRecord(JSON.parse(raw))?.labels ?? [];
	} catch {
		return [];
	}
}

export async function writeLinkedCheckoutOptIns(taskId: string, labels: unknown): Promise<string[]> {
	const normalizedTaskId = normalizeTaskIdForWorktreePath(taskId);
	const normalizedLabels = normalizeLinkedCheckoutLabels(labels);
	await lockedFileSystem.writeJsonFileAtomic(
		getLinkedCheckoutOptInsPath(normalizedTaskId),
		{ taskId: normalizedTaskId, labels: normalizedLabels, savedAt: Date.now() } satisfies LinkedCheckoutOptInRecord,
		{ lock: null },
	);
	return normalizedLabels;
}

export async function setLinkedCheckoutOptIn(input: {
	taskId: string;
	label: string;
	enabled: boolean;
}): Promise<string[]> {
	const label = normalizeLinkedCheckoutLabel(input.label);
	if (!label) {
		throw new Error(`Invalid linked checkout label "${input.label}".`);
	}
	const current = await readLinkedCheckoutOptIns(input.taskId);
	const withoutLabel = current.filter((entry) => entry !== label);
	return await writeLinkedCheckoutOptIns(input.taskId, input.enabled ? [...withoutLabel, label] : withoutLabel);
}

export async function deleteLinkedCheckoutOptIns(taskId: string): Promise<void> {
	await rm(getLinkedCheckoutOptInsPath(taskId), { force: true });
}
