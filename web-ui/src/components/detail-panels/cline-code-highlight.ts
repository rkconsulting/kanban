// Prism grammar registration and language normalisation for fenced code blocks.
import Prism from "prismjs";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-c";
import "prismjs/components/prism-clike";
import "prismjs/components/prism-cpp";
import "prismjs/components/prism-csharp";
import "prismjs/components/prism-css";
import "prismjs/components/prism-go";
import "prismjs/components/prism-java";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-json";
import "prismjs/components/prism-jsx";
import "prismjs/components/prism-markdown";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-markup-templating";
import "prismjs/components/prism-php";
import "prismjs/components/prism-python";
import "prismjs/components/prism-ruby";
import "prismjs/components/prism-rust";
import "prismjs/components/prism-sql";
import "prismjs/components/prism-swift";
import "prismjs/components/prism-tsx";
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-yaml";

const PRISM_LANGUAGE_ALIASES: Record<string, string> = {
	bash: "bash",
	c: "c",
	cpp: "cpp",
	cs: "csharp",
	css: "css",
	go: "go",
	html: "markup",
	java: "java",
	js: "javascript",
	json: "json",
	jsx: "jsx",
	md: "markdown",
	mdx: "markdown",
	php: "php",
	py: "python",
	rb: "ruby",
	rs: "rust",
	sh: "bash",
	sql: "sql",
	swift: "swift",
	ts: "typescript",
	tsx: "tsx",
	typescript: "typescript",
	xml: "markup",
	yaml: "yaml",
	yml: "yaml",
	zsh: "bash",
};

function normalizeLanguageTag(className: string | undefined): string | null {
	if (!className) {
		return null;
	}
	const match = /language-([A-Za-z0-9_-]+)/.exec(className);
	if (!match?.[1]) {
		return null;
	}
	const requestedLanguage = match[1].toLowerCase();
	const resolvedLanguage = PRISM_LANGUAGE_ALIASES[requestedLanguage] ?? requestedLanguage;
	return Prism.languages[resolvedLanguage] ? resolvedLanguage : null;
}

export interface HighlightedCode {
	/** Resolved Prism language id, or null when the fence named no grammar we ship. */
	language: string | null;
	/** Prism-highlighted HTML, or null when there is nothing to highlight. */
	html: string | null;
}

export function highlightCode(code: string, className: string | undefined): HighlightedCode {
	const language = normalizeLanguageTag(className);
	const grammar = language ? (Prism.languages[language] ?? null) : null;
	if (!language || !grammar) {
		return { language: null, html: null };
	}
	return { language, html: Prism.highlight(code, grammar, language) };
}
