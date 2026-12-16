export { AiError, BRAIN_DAY_CAP, setCreditCheck, type CreditCheck, type CreditVerdict, brainDayCapFromEnv, tokens as weightedTokens, runCapUsed, type AiErrorCode, type CallCtx, type ConvBlock, type ConvMessage, call, onModelCall, requestTuning, isNoCredit, logNoCredit, NO_CREDIT_LOG_MS, QUALITY_RUN_TOKEN_CAP, QUALITY_BRAIN_DAY_CAP, setModelTransport, type ModelTransport, type Searched, WEB_SEARCH_TOOL_TYPE } from "./call.ts";
export { maskKey, sealApiKey, testApiKey, testStoredApiKey as testStoredKey } from "./keys.ts";
export { MIN_OUTPUT_TOKENS, ProviderError, type ProviderTarget } from "./providers.ts";
// loadPrompt / render / strings: the eval runner builds the exact request call() sends (dry run, no API call).
export { loadPrompt, render, type CodeTool, type PromptName } from "./prompts.ts";
export { findPii, maskPii, maskRequest, scanPii, strings } from "./scan.ts";
export { flagInjection, HIDDEN_TEXT, scrubPageText } from "./injection.ts";
export { explorerTable, injectionNote, withoutInjection } from "./page-guard.ts";
export { APIError } from "@anthropic-ai/sdk"; // tests (bench): the error type call() reads
