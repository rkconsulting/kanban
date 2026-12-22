// Where the machine-wide usage ledger lives, and the keys its files and buckets use.
//
// Machine-local on purpose: the ledger answers "what did this install spend, and how fast did its
// models generate" — that is a property of this machine, not of any one repository. One file per
// calendar month keeps each write small and makes an old month readable on its own.
import { createHash } from "node:crypto";
import { basename, join, resolve } from "node:path";

import { getRuntimeHomePath } from "../memory/project-memory-paths";

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

function slug(value: string): string {
	const normalized = value
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/gu, "-")
		.replace(/^-+|-+$/gu, "");
	return normalized.length > 0 ? normalized.slice(0, 40) : "project";
}

/** Local calendar day (`YYYY-MM-DD`) for an epoch timestamp. Local, because "today" is the user's day. */
export function resolveUsageDayKey(at: number): string {
	const date = new Date(at);
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local calendar month (`YYYY-MM`) for an epoch timestamp — the unit one file covers. */
export function resolveUsageMonthKey(at: number): string {
	const date = new Date(at);
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

/** Epoch ms at local midnight of a `YYYY-MM-DD` day key. */
export function parseUsageDayKey(day: string): number {
	const [year, month, dayOfMonth] = day.split("-").map((part) => Number.parseInt(part, 10));
	if (!year || !month || !dayOfMonth) {
		return Number.NaN;
	}
	return new Date(year, month - 1, dayOfMonth).getTime();
}

/** A stable, filesystem-safe identity for a repository path (same shape as the time-tracking key). */
export function resolveUsageProjectKey(workspacePath: string): string {
	const digest = createHash("sha256").update(workspacePath).digest("hex").slice(0, 10);
	return `${slug(basename(workspacePath))}-${digest}`;
}

/** Where the monthly files live; overridable so a test (or an isolated run) never writes the real home. */
export function resolveUsageStoreDir(): string {
	const configured = process.env.KANBAN_USAGE_STORE_DIR?.trim();
	return configured ? resolve(configured) : join(getRuntimeHomePath(), "usage");
}

export function resolveUsageMonthPath(month: string): string {
	return join(resolveUsageStoreDir(), `${month}.json`);
}
