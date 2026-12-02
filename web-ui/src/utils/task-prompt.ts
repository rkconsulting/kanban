export interface InlineSuffixClampOptions {
	maxWidthPx: number;
	maxLines: number;
	suffix: string;
	measureText: (value: string) => number;
}

export interface InlineSuffixClampResult {
	text: string;
	isTruncated: boolean;
}

export const DEFAULT_TASK_PROMPT_LABEL_MAX_CHARS = 100;

export function normalizePromptForDisplay(prompt: string): string {
	return prompt.replaceAll(/\s+/g, " ").trim();
}

function stripOuterXmlTag(text: string): string {
	return text
		.replace(/^<[^>]+>/u, "")
		.replace(/<\/[^>]+>$/u, "")
		.trim();
}

export function getTaskPromptDescription(prompt: string, title: string): string {
	const normalizedPrompt = stripOuterXmlTag(normalizePromptForDisplay(prompt));
	const normalizedTitle = normalizePromptForDisplay(title);
	if (!normalizedPrompt) {
		return "";
	}
	if (!normalizedTitle) {
		return normalizedPrompt;
	}
	if (normalizedPrompt === normalizedTitle) {
		return "";
	}
	if (normalizedPrompt.startsWith(normalizedTitle)) {
		const remainder = normalizedPrompt
			.slice(normalizedTitle.length)
			.replace(/^[\s:;,.!?-]+/u, "")
			.trim();
		if (remainder.length > 0) {
			return remainder;
		}
	}
	return normalizedPrompt;
}

function wrapTextByWidth(
	text: string,
	options: Pick<InlineSuffixClampOptions, "maxWidthPx" | "measureText">,
): string[] {
	const normalizedText = normalizePromptForDisplay(text);
	if (!normalizedText) {
		return [];
	}
	const maxWidth = Math.max(0, options.maxWidthPx);
	if (maxWidth <= 0) {
		return [normalizedText];
	}

	const lines: string[] = [];
	let startIndex = 0;

	while (startIndex < normalizedText.length) {
		let low = startIndex + 1;
		let high = normalizedText.length;
		let fitIndex = startIndex + 1;

		while (low <= high) {
			const middle = Math.floor((low + high) / 2);
			const candidate = normalizedText.slice(startIndex, middle);
			if (options.measureText(candidate) <= maxWidth) {
				fitIndex = middle;
				low = middle + 1;
			} else {
				high = middle - 1;
			}
		}

		let endIndex = fitIndex;
		if (endIndex < normalizedText.length) {
			const lastSpaceIndex = normalizedText.lastIndexOf(" ", endIndex - 1);
			if (lastSpaceIndex >= startIndex) {
				endIndex = lastSpaceIndex;
			}
		}

		const line = normalizedText.slice(startIndex, endIndex).trim();
		if (!line) {
			startIndex += 1;
			continue;
		}

		lines.push(line);
		startIndex = endIndex;
		while (normalizedText[startIndex] === " ") {
			startIndex += 1;
		}
	}

	return lines;
}

export function truncateTaskPromptLabel(prompt: string, maxChars = DEFAULT_TASK_PROMPT_LABEL_MAX_CHARS): string {
	if (maxChars <= 0) {
		return "";
	}
	const normalized = normalizePromptForDisplay(prompt);
	if (normalized.length <= maxChars) {
		return normalized;
	}
	const truncated = normalized.slice(0, maxChars).trimEnd();
	return `${truncated}…`;
}

function clampNormalizedText(normalizedText: string, options: InlineSuffixClampOptions): InlineSuffixClampResult {
	if (options.maxLines <= 0 || options.maxWidthPx <= 0) {
		return {
			text: normalizedText,
			isTruncated: false,
		};
	}

	const wrappedLines = wrapTextByWidth(normalizedText, options);
	if (wrappedLines.length <= options.maxLines) {
		return {
			text: normalizedText,
			isTruncated: false,
		};
	}

	let low = 0;
	let high = normalizedText.length;
	let bestFitIndex = 0;

	while (low <= high) {
		const middle = Math.floor((low + high) / 2);
		const candidate = normalizedText.slice(0, middle).trimEnd();
		const lines = wrapTextByWidth(`${candidate}${options.suffix}`, options);
		if (lines.length <= options.maxLines) {
			bestFitIndex = middle;
			low = middle + 1;
		} else {
			high = middle - 1;
		}
	}

	let truncatedText = normalizedText.slice(0, bestFitIndex).trimEnd();
	if (bestFitIndex < normalizedText.length && normalizedText[bestFitIndex] !== " ") {
		const lastSpaceIndex = truncatedText.lastIndexOf(" ");
		if (lastSpaceIndex > 0) {
			truncatedText = truncatedText.slice(0, lastSpaceIndex).trimEnd();
		}
	}

	return {
		text: truncatedText,
		isTruncated: true,
	};
}

// Wrapping measures text with a canvas, so its cost scales with the number of
// characters considered. Board columns render hundreds of cards per project, and task
// prompts can be tens of thousands of characters long, so clamping only ever measures a
// window sized to the visible line budget. Anything beyond it is guaranteed truncated.
const MIN_MEASUREMENT_CHARS_PER_LINE = 120;
const APPROXIMATE_CHARACTER_WIDTH_PX = 3;

function resolveMeasurementCharacterLimit(options: InlineSuffixClampOptions): number {
	const approximateCharsPerLine = Math.max(
		MIN_MEASUREMENT_CHARS_PER_LINE,
		Math.ceil(Math.max(0, options.maxWidthPx) / APPROXIMATE_CHARACTER_WIDTH_PX),
	);
	return options.maxLines * approximateCharsPerLine + options.suffix.length;
}

export function clampTextWithInlineSuffix(text: string, options: InlineSuffixClampOptions): InlineSuffixClampResult {
	const normalizedText = normalizePromptForDisplay(text);
	if (!normalizedText) {
		return {
			text: "",
			isTruncated: false,
		};
	}

	const measurementLimit = resolveMeasurementCharacterLimit(options);
	if (normalizedText.length <= measurementLimit) {
		return clampNormalizedText(normalizedText, options);
	}

	const measured = clampNormalizedText(normalizedText.slice(0, measurementLimit), options);
	if (measured.isTruncated) {
		return measured;
	}
	// Only reachable when the window fit into the line budget (an unusually wide panel).
	// Fall back to the exact measurement so the output stays correct.
	return clampNormalizedText(normalizedText, options);
}
