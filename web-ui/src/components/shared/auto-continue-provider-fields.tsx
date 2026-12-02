// Provider selection and credentials for auto-continue.
//
// Tier 1 can run Jev through OpenRouter or call TypeSafe's System One API directly. The two
// providers use different keys, so only the selected provider's credential field is shown; the
// other draft value is preserved when the user switches back.
import type { RuntimeAutoContinueDecisionsProvider } from "@runtime-contract";

import { cn } from "@/components/ui/cn";

const PROVIDER_OPTIONS: ReadonlyArray<{ id: RuntimeAutoContinueDecisionsProvider; label: string }> = [
	{ id: "openrouter", label: "OpenRouter" },
	{ id: "typesafe", label: "TypeSafe" },
];

// Mirrors `RUNTIME_AUTO_CONTINUE_PROVIDER_DEFAULT_MODEL` on the runtime side. Kept local so merely
// opening this panel does not pull the zod-heavy api-contract module into the browser bundle.
const PROVIDER_DEFAULT_MODEL: Record<RuntimeAutoContinueDecisionsProvider, string> = {
	openrouter: "~typesafe/jev-latest",
	typesafe: "jev-latest",
};

const INPUT_CLASS =
	"rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-text-primary font-mono focus:border-border-focus focus:outline-none disabled:opacity-40";

export function defaultModelForProvider(provider: RuntimeAutoContinueDecisionsProvider): string {
	return PROVIDER_DEFAULT_MODEL[provider];
}

export interface AutoContinueProviderFieldsProps {
	provider: RuntimeAutoContinueDecisionsProvider;
	model: string;
	openRouterApiKey: string;
	typeSafeApiKey: string;
	openRouterApiKeyConfigured: boolean;
	openRouterApiKeyShared: boolean;
	typeSafeApiKeyConfigured: boolean;
	disabled: boolean;
	onProviderChange: (provider: RuntimeAutoContinueDecisionsProvider) => void;
	onModelChange: (model: string) => void;
	onOpenRouterApiKeyChange: (apiKey: string) => void;
	onTypeSafeApiKeyChange: (apiKey: string) => void;
}

export function AutoContinueProviderFields({
	provider,
	model,
	openRouterApiKey,
	typeSafeApiKey,
	openRouterApiKeyConfigured,
	openRouterApiKeyShared,
	typeSafeApiKeyConfigured,
	disabled,
	onProviderChange,
	onModelChange,
	onOpenRouterApiKeyChange,
	onTypeSafeApiKeyChange,
}: AutoContinueProviderFieldsProps): React.ReactElement {
	const isOpenRouter = provider === "openrouter";
	return (
		<>
			<div className="grid gap-1 text-[13px] text-text-primary">
				<span>Decision provider</span>
				<div
					role="radiogroup"
					aria-label="Decision provider"
					className="inline-flex w-fit gap-1 rounded-md border border-border bg-surface-2 p-1"
				>
					{PROVIDER_OPTIONS.map((option) => (
						<button
							key={option.id}
							type="button"
							role="radio"
							aria-checked={provider === option.id}
							disabled={disabled}
							onClick={() => onProviderChange(option.id)}
							className={cn(
								"rounded-sm px-3 py-1 text-[12px] transition-colors disabled:opacity-40",
								provider === option.id
									? "bg-surface-4 text-text-primary"
									: "text-text-secondary hover:text-text-primary",
							)}
						>
							{option.label}
						</button>
					))}
				</div>
				<span className="text-text-secondary text-[12px]">
					OpenRouter proxies Jev through its Decisions API. TypeSafe calls the System One API directly.
				</span>
			</div>

			{isOpenRouter ? (
				<label className="grid gap-1 text-[13px] text-text-primary">
					<span>OpenRouter API key</span>
					<input
						type="password"
						value={openRouterApiKey}
						disabled={disabled}
						placeholder={openRouterApiKeyPlaceholder(openRouterApiKeyConfigured, openRouterApiKeyShared)}
						onChange={(event) => onOpenRouterApiKeyChange(event.target.value)}
						className={INPUT_CLASS}
					/>
					<span className="text-text-secondary text-[12px]">
						{openRouterApiKeyHelp(openRouterApiKeyConfigured, openRouterApiKeyShared)}
					</span>
				</label>
			) : (
				<label className="grid gap-1 text-[13px] text-text-primary">
					<span>TypeSafe API key</span>
					<input
						type="password"
						value={typeSafeApiKey}
						disabled={disabled}
						placeholder={
							typeSafeApiKeyConfigured ? "Already set — enter a new key to replace it" : "Paste a TypeSafe key"
						}
						onChange={(event) => onTypeSafeApiKeyChange(event.target.value)}
						className={INPUT_CLASS}
					/>
					<span className="text-text-secondary text-[12px]">
						Stored in the runtime's settings file and never sent back to the browser. Falls back to the
						TYPESAFE_API_KEY environment variable. Create a key at console.typesafe.ai.
					</span>
				</label>
			)}

			<label className="grid gap-1 text-[13px] text-text-primary">
				<span>Decision model</span>
				<input
					type="text"
					value={model}
					disabled={disabled}
					onChange={(event) => onModelChange(event.target.value)}
					className={INPUT_CLASS}
				/>
				<span className="text-text-secondary text-[12px]">
					{isOpenRouter ? (
						<>
							<code className="font-mono">~typesafe/jev-latest</code> tracks the newest Jev release; pin{" "}
							<code className="font-mono">typesafe/jev-1.13</code> to keep a tuned threshold stable.
						</>
					) : (
						<>
							<code className="font-mono">jev-latest</code> tracks the newest Jev release on TypeSafe's API; pin{" "}
							<code className="font-mono">jev-1.13</code> to keep a tuned threshold stable.
						</>
					)}
				</span>
			</label>
		</>
	);
}

function openRouterApiKeyPlaceholder(configured: boolean, shared: boolean): string {
	if (configured) {
		return "Already set — enter a new key to replace it";
	}
	if (shared) {
		return "Reusing the Cline OpenRouter key";
	}
	return "sk-or-…";
}

function openRouterApiKeyHelp(configured: boolean, shared: boolean): string {
	if (configured) {
		return "Stored in the runtime's settings file and never sent back to the browser.";
	}
	if (shared) {
		return "Auto-continue is using the OpenRouter key from your main Cline provider connection. Enter a key here to override it.";
	}
	return "Stored in the runtime's settings file and never sent back to the browser. Falls back to OPENROUTER_API_KEY, then your Cline OpenRouter connection.";
}
