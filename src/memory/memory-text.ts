// Text helpers shared by the memory stores: template interpolation, byte
// bounding and home-directory shortening. Kept separate from any single store so
// the project and global layers cannot drift apart.
import { homedir } from "node:os";

/** Replaces every `{{token}}` occurrence, leaving unknown tokens untouched. */
export function applyTemplate(template: string, values: Record<string, string>): string {
	let result = template;
	for (const [token, value] of Object.entries(values)) {
		result = result.replaceAll(`{{${token}}}`, value);
	}
	return result;
}

/** Truncates to a byte budget, appending a marker so a partial block is obvious. */
export function boundText(text: string, maxBytes: number | undefined): string {
	if (typeof maxBytes !== "number" || !Number.isFinite(maxBytes) || maxBytes <= 0) {
		return text;
	}
	const buffer = Buffer.from(text, "utf8");
	if (buffer.byteLength <= maxBytes) {
		return text;
	}
	const suffix = "\n\n[memory truncated]";
	const limit = Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"));
	return `${buffer.subarray(0, limit).toString("utf8")}${suffix}`;
}

/**
 * `~/dev/projects/x` instead of `/Users/me/dev/projects/x`: an injected prompt
 * pays for every byte, and the project table is mostly paths.
 */
export function shortenHomePath(path: string): string {
	const normalized = path.replaceAll("\\", "/").replace(/\/+$/u, "");
	const home = homedir().replaceAll("\\", "/").replace(/\/+$/u, "");
	if (!home) {
		return normalized;
	}
	if (normalized === home) {
		return "~";
	}
	if (normalized.startsWith(`${home}/`)) {
		return `~/${normalized.slice(home.length + 1)}`;
	}
	return normalized;
}

/** Byte length of a string as UTF-8, which is what a prompt budget is counted in. */
export function byteLength(text: string): number {
	return Buffer.byteLength(text, "utf8");
}
