import type { Effect } from 'effect';
import type { BudgetSnapshot } from '../application/budget.ts';
import type { ReviewToolCall } from '../mcp/tools.ts';

export type ModelProtocol =
  'openai-chat-completions' | 'openai-responses' | 'anthropic-messages' | 'gemini-generate-content';
export type DriverIdentity = 'openai' | 'anthropic' | 'gemini';
export type ModelRole = unknown;
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type ReasoningSummary = 'auto' | 'concise' | 'detailed';
export interface BindingCapabilities {
  readonly tools: boolean;
  readonly strictJson: boolean;
  readonly jsonObject?: boolean;
  readonly temperature: boolean;
  readonly reasoningEfforts: readonly ReasoningEffort[];
  readonly reasoningSummaries: readonly ReasoningSummary[];
}
export interface ModelBinding {
  readonly id: string;
  readonly driver: DriverIdentity;
  readonly protocol: ModelProtocol;
  readonly provider: string;
  readonly baseURL: string;
  readonly model: string;
  readonly credential: CredentialReference;
  readonly capabilities: BindingCapabilities;
}
export interface ResolvedModelBinding extends Omit<ModelBinding, 'credential'> {
  readonly credential: SelectedCredential;
}
export interface ModelCapabilities extends BindingCapabilities {
  readonly source: 'declared';
  readonly driver: DriverIdentity;
  readonly protocol: ModelProtocol;
  readonly streaming: false;
  readonly continuation: true;
}
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };
export type ModelMessage =
  | { readonly role: 'system' | 'user' | 'assistant'; readonly content: string }
  | { readonly role: 'tool'; readonly callId: string; readonly content: string };
export interface ModelTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonObject;
}
export type OutputPolicy =
  | { readonly mode: 'text' }
  | {
      readonly mode: 'strict-json' | 'portable-json' | 'json-object';
      readonly name: string;
      readonly schema: JsonObject;
    };
/** Opaque, bounded native state, never a public report or a source of configuration authority. */
export interface ModelContinuation {
  readonly version: 1;
  readonly binding: string;
  readonly state: string;
}
export interface ModelRequest {
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ModelTool[];
  readonly output: OutputPolicy;
  readonly maxOutputTokens: number;
  readonly limits: { readonly timeoutMs: number; readonly maxRequestBytes: number; readonly maxResponseBytes: number };
  readonly reasoning?: { readonly effort?: ReasoningEffort; readonly summary?: ReasoningSummary };
  readonly temperature?: number;
  readonly continuation?: ModelContinuation;
}
export interface ModelResponse {
  readonly bindingId: string;
  readonly id: string;
  readonly model: string;
  readonly text: string;
  readonly toolCalls: readonly { readonly id: string; readonly name: string; readonly arguments: JsonObject }[];
  readonly finish: 'stop' | 'tool-calls';
  readonly nativeFinish: string;
  readonly usage: {
    readonly inputTokens: number | null;
    readonly outputTokens: number | null;
    readonly totalTokens: number | null;
    readonly cachedInputTokens: number | null;
    readonly reasoningTokens: number | null;
  };
  readonly continuation: ModelContinuation;
  readonly json?: JsonValue;
}
export type ConversationToolRoute =
  | Omit<Extract<ReviewToolCall, { kind: 'capture' }>, 'arguments'>
  | Omit<Extract<ReviewToolCall, { kind: 'mcp' }>, 'arguments'>;
export interface ConversationTool {
  readonly definition: ModelTool;
  readonly route: ConversationToolRoute;
}
export type ConversationFailureCode =
  'invalid-request' | 'invalid-response' | 'model' | 'tool' | 'tool-timeout' | 'tool-result-bytes';
export const TOOL_FAILURE_CODES = [
  'invalid-input',
  'invalid-line-range',
  'invalid-path',
  'invalid-file-id',
  'invalid-query',
  'invalid-arguments',
  'invalid-name',
  'source-missing',
  'access-denied',
  'capture-changed',
  'symlink-denied',
  'source-byte-limit',
  'binary-source',
  'source-depth',
  'source-file-limit',
  'invalid-manifest',
  'deadline',
  'byte-limit',
  'attempt-limit',
  'busy',
  'invalid-session',
  'tool-denied',
  'unknown-connection',
  'discovery-required',
  'invalid-result',
  'json-depth',
  'transport-failed',
  'session-closed',
  'invalid-body',
  'invalid-json',
  'redaction-collision',
  'redaction-failed',
  'destination-denied',
  'redirect-denied',
  'operation-failed',
] as const;
export interface ConversationToolDiagnostic {
  readonly name: string;
  readonly code: (typeof TOOL_FAILURE_CODES)[number];
}
export class ConversationFailure extends Error {
  readonly code: ConversationFailureCode;
  readonly tool: ConversationToolDiagnostic | undefined;
  readonly correctable: boolean;
  constructor(code: ConversationFailureCode, tool?: ConversationToolDiagnostic, correctable = false) {
    super(`Conversation ${code}`);
    this.name = 'ConversationFailure';
    this.code = code;
    this.tool = tool;
    this.correctable = correctable;
  }
}
export interface ConversationCheckpoint {
  readonly continuation: ModelContinuation;
  readonly messages: readonly ModelMessage[];
  /** Ephemeral unvalidated JSON for bounded correction context, never an accepted candidate or artifact. */
  readonly rejectedCandidate?: JsonValue;
}
export interface ConversationRequest {
  readonly version: 1;
  readonly continuation?: ModelContinuation;
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ConversationTool[];
  readonly output: Exclude<OutputPolicy, { mode: 'text' }>;
  readonly maxOutputTokens: number;
  readonly limits: ModelRequest['limits'] & {
    /** @deprecated Accepted for configuration compatibility; run-wide budgets govern tools. */
    readonly toolTimeoutMs?: number;
    /** @deprecated Accepted for configuration compatibility; run-wide budgets govern tools. */
    readonly maxToolResultBytes?: number;
  };
  readonly reasoning?: ModelRequest['reasoning'];
  readonly temperature?: number;
}
export interface ConversationResult {
  readonly version: 1;
  readonly kind: 'candidate';
  readonly candidate: JsonValue;
  readonly bindingId: string;
  readonly model: string;
  readonly nativeFinish: string;
  readonly turns: number;
  readonly toolCalls: number;
  readonly toolErrors: number;
  readonly requiredCapabilityFailure: boolean;
  readonly budget: BudgetSnapshot;
}
export type CredentialReference = { readonly kind: 'none' } | { readonly kind: 'api-key'; readonly reference: string };
export type SelectedCredential = { readonly kind: 'none' } | { readonly kind: 'api-key'; readonly value: string };

export type ModelFailureCode =
  | 'invalid-binding'
  | 'invalid-request'
  | 'unsupported-control'
  | 'transport'
  | 'timeout'
  | 'provider'
  | 'invalid-response'
  | 'output-schema'
  | 'refusal'
  | 'incomplete'
  | 'credential-exposure';
export const MODEL_REJECTION_SUBCODES = [
  'native-shape',
  'native-unexpected-field',
  'native-missing-field',
  'native-type',
  'native-value',
  'native-limit',
  'native-envelope',
  'native-finish',
  'native-tool-name',
  'native-tool-id',
  'native-tool-calls',
  'native-continuation',
  'transport-content-type',
  'transport-body',
  'transport-response-bytes',
  'transport-json',
  'json-syntax',
  'json-schema',
] as const;
export interface ModelRejection {
  readonly subcode: (typeof MODEL_REJECTION_SUBCODES)[number];
  readonly path?: string;
  readonly schemaPath?: string;
  readonly keyword?: string;
  readonly missingProperty?: string;
}
export class ModelFailure extends Error {
  readonly code: ModelFailureCode;
  readonly status: number | undefined;
  readonly usage: ModelResponse['usage'] | undefined;
  readonly nativeFinish: string | undefined;
  readonly guardOrigin: 'request' | 'response' | undefined;
  readonly rejection: ModelRejection | undefined;
  readonly rejections: readonly ModelRejection[] | undefined;
  #recovery: (ConversationCheckpoint & { readonly responseBytes: number }) | undefined;
  recovery(): (ConversationCheckpoint & { readonly responseBytes: number }) | undefined {
    return this.#recovery;
  }
  withRecovery(value: ConversationCheckpoint & { readonly responseBytes: number }): this {
    this.#recovery = value;
    return this;
  }
  constructor(
    code: ModelFailureCode,
    status?: number,
    observed?: {
      readonly usage?: ModelResponse['usage'];
      readonly nativeFinish?: string;
      readonly guardOrigin?: 'request' | 'response';
      readonly rejection?: ModelRejection;
      readonly rejections?: readonly ModelRejection[];
    },
  ) {
    super(`Model ${code}`);
    this.name = 'ModelFailure';
    this.code = code;
    this.status = status;
    this.usage = observed?.usage;
    this.nativeFinish = observed?.nativeFinish;
    this.guardOrigin = observed?.guardOrigin;
    this.rejection = observed?.rejection;
    this.rejections = observed?.rejections;
  }
}

/** One native protocol turn, not an SDK-owned agent loop or an implicit failover policy. */
export interface ModelDriver {
  generate(binding: ResolvedModelBinding, request: ModelRequest): Effect.Effect<ModelResponse, Error>;
  capabilities(binding: ResolvedModelBinding): Effect.Effect<ModelCapabilities, Error>;
}
