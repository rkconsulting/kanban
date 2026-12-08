// A proper merge of two project-memory versions git could not reconcile.
//
// Project memory is written by a background pass in the user's checkout, so it is the one
// file that reliably lands on a branch twice: the checkout carries an unpushed memory
// commit, origin gets another one, and every branch move then stops on the same file. A
// line-based union is not good enough for prose, so the merge is a model call that keeps
// the durable facts from both sides, and a deterministic union is only the fallback for
// when no model is configured.
//
// The size budget is a maintenance threshold, not a hard cap: a merged memory that exceeds
// it is handed to the compaction prompt once, which is exactly "merge properly, and
// consolidate when the result grows past the limit".
import type { ResolvedClineLaunchConfig } from "../cline-sdk/cline-provider-service";
import { createClineProviderService } from "../cline-sdk/cline-provider-service";
import { runSdkOneShotCompletion } from "../cline-sdk/sdk-provider-boundary";
import { boundText } from "./memory-text";
import { renderMemoryCompactionPrompt, renderMemoryMergePrompt } from "./project-memory-prompt";
import { resolveEffectiveProjectMemorySettings } from "./project-memory-store";

export type ProjectMemoryMergeSource = "equal" | "single-side" | "llm" | "union";

export interface ProjectMemoryMergeResult {
	content: string;
	source: ProjectMemoryMergeSource;
	/** True when the merged result exceeded the budget and was compacted. */
	compacted: boolean;
	error: string | null;
}

export interface ProjectMemoryMergeDeps {
	resolveLaunchConfig?: () => Promise<
		Pick<ResolvedClineLaunchConfig, "providerId" | "modelId" | "apiKey" | "baseUrl">
	>;
	runCompletion?: typeof runSdkOneShotCompletion;
}

const MERGE_SYSTEM_PROMPT =
	"You merge two versions of a durable project memory for a coding agent. Follow the user instructions exactly and output only markdown.";

let cachedLaunchConfigResolver: ProjectMemoryMergeDeps["resolveLaunchConfig"] | null = null;

function defaultResolveLaunchConfig(): ReturnType<NonNullable<ProjectMemoryMergeDeps["resolveLaunchConfig"]>> {
	if (!cachedLaunchConfigResolver) {
		const providerService = createClineProviderService();
		cachedLaunchConfigResolver = async () => await providerService.resolveLaunchConfig();
	}
	return cachedLaunchConfigResolver();
}

function estimateMaxOutputTokens(maxBytes: number): number {
	return Math.min(8192, Math.max(512, Math.ceil(maxBytes / 3)));
}

function significantLine(line: string): boolean {
	return line.replace(/[\s#>*_`-]/gu, "").length > 0;
}

/**
 * Deterministic fallback: keep every line of `ours` in order, then append the lines of
 * `theirs` that `ours` does not already contain. Content is preserved on both sides, which
 * is what a memory file must guarantee even when no model is available; the next
 * consolidation pass is what tidies the duplication.
 */
export function unionMergeMemory(ours: string, theirs: string): string {
	const seen = new Set<string>();
	const lines: string[] = [];
	const push = (line: string) => {
		const key = line.trim();
		if (significantLine(line)) {
			if (seen.has(key)) {
				return;
			}
			seen.add(key);
		}
		lines.push(line);
	};
	// Outer whitespace is not content: keeping it would insert blank lines between the two
	// sides' sections. Interior blank lines survive.
	for (const line of ours.trim().split("\n")) {
		push(line);
	}
	for (const line of theirs.trim().split("\n")) {
		push(line);
	}
	return lines
		.join("\n")
		.replace(/\n{3,}/gu, "\n\n")
		.trim();
}

/** Merge two memory versions, using the model when one is configured. */
export async function mergeProjectMemoryContent(
	input: { repoRoot: string; base: string; ours: string; theirs: string },
	deps: ProjectMemoryMergeDeps = {},
): Promise<ProjectMemoryMergeResult> {
	const ours = input.ours.trim();
	const theirs = input.theirs.trim();
	const idempotent = (content: string, source: ProjectMemoryMergeSource): ProjectMemoryMergeResult => ({
		content,
		source,
		compacted: false,
		error: null,
	});

	if (ours === theirs) {
		return idempotent(ours, "equal");
	}
	if (!ours) {
		return idempotent(theirs, "single-side");
	}
	if (!theirs) {
		return idempotent(ours, "single-side");
	}

	const settings = await resolveEffectiveProjectMemorySettings(input.repoRoot);
	let merged: string | null = null;
	let error: string | null = null;
	try {
		const launchConfig = await (deps.resolveLaunchConfig ?? defaultResolveLaunchConfig)();
		if (launchConfig.modelId) {
			const runCompletion = deps.runCompletion ?? runSdkOneShotCompletion;
			const completion = await runCompletion({
				providerId: launchConfig.providerId,
				modelId: launchConfig.modelId,
				apiKey: launchConfig.apiKey,
				baseUrl: launchConfig.baseUrl,
				systemPrompt: MERGE_SYSTEM_PROMPT,
				userPrompt: renderMemoryMergePrompt({
					template: settings.mergePrompt,
					base: input.base,
					ours,
					theirs,
					maxBytes: settings.maxBytes,
				}),
				maxOutputTokens: estimateMaxOutputTokens(settings.maxBytes),
			});
			if (completion.trim()) {
				merged = completion.trim();
			}
		}
	} catch (mergeError) {
		error = mergeError instanceof Error ? mergeError.message : String(mergeError);
	}

	// A memory file that shrinks to nothing would silently drop knowledge, so an empty or
	// missing answer falls back to the deterministic union rather than to one side.
	const source: ProjectMemoryMergeSource = merged ? "llm" : "union";
	let content = merged ?? unionMergeMemory(ours, theirs);
	let compacted = false;

	if (Buffer.byteLength(content, "utf8") > settings.maxBytes && settings.compactionEnabled) {
		try {
			const launchConfig = await (deps.resolveLaunchConfig ?? defaultResolveLaunchConfig)();
			if (launchConfig.modelId) {
				const runCompletion = deps.runCompletion ?? runSdkOneShotCompletion;
				const completion = await runCompletion({
					providerId: launchConfig.providerId,
					modelId: launchConfig.modelId,
					apiKey: launchConfig.apiKey,
					baseUrl: launchConfig.baseUrl,
					systemPrompt: MERGE_SYSTEM_PROMPT,
					userPrompt: renderMemoryCompactionPrompt({
						template: settings.compactionPrompt,
						memory: content,
						maxBytes: settings.maxBytes,
					}),
					maxOutputTokens: estimateMaxOutputTokens(settings.maxBytes),
				});
				if (completion.trim()) {
					content = completion.trim();
					compacted = true;
				}
			}
		} catch (compactionError) {
			error = error ?? (compactionError instanceof Error ? compactionError.message : String(compactionError));
		}
	}

	return { content: boundText(content, settings.maxBytes), source, compacted, error };
}
