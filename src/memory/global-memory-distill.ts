// Promoting global memory into `.clinerules`.
//
// This is the one place where a machine-local fact becomes a committed,
// team-shared rule, so it is **manual by design**: the runtime only ever produces
// a *proposal*, and writing it is a separate, explicit call. A rule changes how
// every agent behaves in a published repository; that must never happen
// unattended.
import { mkdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ResolvedClineLaunchConfig } from "../cline-sdk/cline-provider-service";
import { runSdkOneShotCompletion } from "../cline-sdk/sdk-provider-boundary";
import { lockedFileSystem } from "../fs/locked-file-system";
import { stripShorthandSection } from "./global-memory-directory";
import { loadGlobalMemoryContent } from "./global-memory-store";
import { applyTemplate, boundText } from "./memory-text";
import { loadProjectMemoryContent } from "./project-memory-store";

export interface GlobalMemoryDistillDeps {
	resolveLaunchConfig: () => Promise<Pick<ResolvedClineLaunchConfig, "providerId" | "modelId" | "apiKey" | "baseUrl">>;
	runCompletion?: typeof runSdkOneShotCompletion;
}

const MAX_OUTPUT_TOKENS = 1024;
const MAX_PROPOSAL_BYTES = 4096;
const MARKER = "<!-- kanban:global-memory -->";

export const DEFAULT_GLOBAL_DISTILL_PROMPT = `Turn the machine-wide notes below into rules for THIS repository's \`.clinerules\`.

Only keep what is true for any agent working in this repository and safe for a teammate to read.
Drop every machine path, project shorthand, personal alias, credential location, and anything that is only true on one machine — those belong in global memory, not in a committed file.

Rules:
- Output ONLY markdown bullets. No preamble and no outer code fence.
- Phrase each rule as an instruction ("Use uv to run tests", not "The user uses uv").
- Prefer a handful of high-value rules over a long list; output nothing if nothing qualifies.
- Stay under {{max_bytes}} bytes.

Global memory (machine-local):
{{global_memory}}

Project memory (this repository):
{{project_memory}}

Existing .clinerules in this repository:
{{existing_rules}}`;

export interface DistillResult {
	ok: boolean;
	/** The proposed rules markdown; empty when nothing qualified. */
	proposal: string;
	error?: string;
	skipped?: "memory_empty" | "empty_result";
}

export async function distillGlobalMemoryToRules(
	deps: GlobalMemoryDistillDeps,
	input: { repoRoot: string },
): Promise<DistillResult> {
	const globalMemory = stripShorthandSection(await loadGlobalMemoryContent());
	if (!globalMemory.trim()) {
		return { ok: true, proposal: "", skipped: "memory_empty" };
	}
	try {
		const launchConfig = await deps.resolveLaunchConfig();
		if (!launchConfig.modelId) {
			throw new Error("No default model is configured for distillation.");
		}
		const [projectMemory, existingRules] = await Promise.all([
			loadProjectMemoryContent(input.repoRoot),
			readClineRules(input.repoRoot),
		]);
		const runCompletion = deps.runCompletion ?? runSdkOneShotCompletion;
		const completion = await runCompletion({
			providerId: launchConfig.providerId,
			modelId: launchConfig.modelId,
			apiKey: launchConfig.apiKey,
			baseUrl: launchConfig.baseUrl,
			systemPrompt: "You distill durable, portable engineering rules from notes. Answer with markdown bullets only.",
			userPrompt: applyTemplate(DEFAULT_GLOBAL_DISTILL_PROMPT, {
				global_memory: boundText(globalMemory, 8000),
				project_memory: boundText(projectMemory.trim(), 8000) || "(none)",
				existing_rules: boundText(existingRules.trim(), 4000) || "(none)",
				max_bytes: String(MAX_PROPOSAL_BYTES),
			}),
			maxOutputTokens: MAX_OUTPUT_TOKENS,
		});
		const proposal = completion.trim();
		if (!proposal) {
			return { ok: true, proposal: "", skipped: "empty_result" };
		}
		return { ok: true, proposal: boundText(proposal, MAX_PROPOSAL_BYTES) };
	} catch (error) {
		return {
			ok: false,
			proposal: "",
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

export interface ClineRulesTarget {
	path: string;
	/** `.clinerules` may be a file or a directory; the target depends on which. */
	isDirectory: boolean;
}

export async function resolveClineRulesTarget(repoRoot: string): Promise<ClineRulesTarget> {
	const base = join(repoRoot, ".clinerules");
	try {
		if ((await stat(base)).isDirectory()) {
			return { path: join(base, "global-memory.md"), isDirectory: true };
		}
	} catch {
		// Not a directory (or missing): treat it as the file form.
	}
	return { path: base, isDirectory: false };
}

async function readClineRules(repoRoot: string): Promise<string> {
	const target = await resolveClineRulesTarget(repoRoot);
	try {
		return await readFile(target.path, "utf8");
	} catch {
		return "";
	}
}

/**
 * Appends an accepted proposal. Called only from an explicit user action, never
 * from the background pass, and it reports what it wrote so the UI can say so.
 */
export async function appendRulesToClineRules(
	repoRoot: string,
	rules: string,
): Promise<{ path: string; bytes: number }> {
	const trimmed = rules.trim();
	if (!trimmed) {
		throw new Error("Nothing to append: the proposal was empty.");
	}
	const target = await resolveClineRulesTarget(repoRoot);
	await mkdir(dirname(target.path), { recursive: true });
	const existing = await readFile(target.path, "utf8").catch(() => "");
	const separator = existing.trim().length > 0 ? "\n\n" : "";
	const body = `${MARKER}\n${trimmed}\n`;
	await lockedFileSystem.writeTextFileAtomic(target.path, `${existing.trimEnd()}${separator}${body}`, {
		executable: false,
	});
	return { path: target.path, bytes: Buffer.byteLength(body, "utf8") };
}
