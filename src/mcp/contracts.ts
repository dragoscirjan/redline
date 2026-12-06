import { isAbsolute } from 'node:path';

export class McpFailure extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`MCP ${code}`);
    this.name = 'McpFailure';
    this.code = code;
  }
}

export const MCP_LIMITS = Object.freeze({
  connections: 8,
  tools: 256,
  pages: 32,
  schemaBytes: 65_536,
  argumentBytes: 65_536,
  messageBytes: 1_048_576,
  catalogBytes: 4_194_304,
  concurrency: 4,
  attempts: 100,
  transportBytes: 16_777_216,
  connectMs: 10_000,
  callMs: 30_000,
  lifetimeMs: 120_000,
});
export type McpLimits = { readonly [Key in keyof typeof MCP_LIMITS]: number };
export type ExecutionProfile = 'local' | 'docker' | 'untrusted-ci';
export interface ToolPermission {
  readonly name: string;
  readonly readOnly: boolean;
}
export interface McpServerConfiguration {
  readonly id: string;
  readonly required: boolean;
  readonly tools: readonly ToolPermission[];
  readonly transport:
    | {
        readonly kind: 'stdio';
        readonly executable: string;
        readonly args: readonly string[];
        readonly cwd: string;
        readonly environment: Readonly<Record<string, string>>;
        readonly credentials: Readonly<Record<string, string>>;
      }
    | {
        readonly kind: 'http';
        readonly url: string;
        readonly headers: Readonly<Record<string, string>>;
        readonly credentials: Readonly<Record<string, string>>;
      };
}
export interface McpSession {
  readonly connectionId: string;
}
export interface McpToolCall {
  readonly name: string;
  readonly arguments: unknown;
}
export interface McpToolDefinition {
  readonly connectionId: string;
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: unknown;
  readonly outputSchema?: unknown;
}
export type McpToolCatalog = readonly McpToolDefinition[];
export interface McpToolResult {
  readonly status: 'success' | 'tool-error';
  readonly content: unknown;
  readonly structuredContent?: unknown;
  readonly redacted: boolean;
}
export interface McpObservation {
  readonly connectionId: string;
  readonly stage: 'connect' | 'discover' | 'call';
  readonly status: 'attempted' | 'success' | 'tool-error' | 'failed';
  readonly required: boolean;
}

export function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new McpFailure('invalid-input');
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new McpFailure('invalid-input');
  return value as Record<string, unknown>;
}
export function keys(value: Record<string, unknown>, expected: readonly string[]): void {
  if (Object.keys(value).length !== expected.length || expected.some((key) => !Object.hasOwn(value, key))) {
    throw new McpFailure('invalid-input');
  }
}
export function text(value: unknown): string {
  if (typeof value !== 'string' || value.includes('\0') || value.length > 65_536) throw new McpFailure('invalid-input');
  return value;
}
export function name(value: unknown): string {
  const result = text(value);
  if (!/^[a-zA-Z0-9_.-]{1,128}$/u.test(result)) throw new McpFailure('invalid-name');
  return result;
}
function stringMap(value: unknown): Record<string, string> {
  const entries = Object.entries(record(value));
  if (entries.length > 128) throw new McpFailure('invalid-input');
  return Object.fromEntries(entries.map(([key, value]) => [text(key), text(value)]));
}
export function configuration(value: unknown, profile: ExecutionProfile): McpServerConfiguration {
  const item = record(value);
  keys(item, ['id', 'required', 'tools', 'transport']);
  const id = name(item.id);
  if (typeof item.required !== 'boolean' || !Array.isArray(item.tools) || item.tools.length > MCP_LIMITS.tools) {
    throw new McpFailure('invalid-input');
  }
  const selected = new Set<string>();
  const tools = item.tools.map((value: unknown): ToolPermission => {
    const tool = record(value);
    keys(tool, ['name', 'readOnly']);
    const toolName = name(tool.name);
    if (selected.has(toolName) || typeof tool.readOnly !== 'boolean') throw new McpFailure('invalid-permission');
    if (profile === 'untrusted-ci' && !tool.readOnly) throw new McpFailure('profile-denied');
    selected.add(toolName);
    return Object.freeze({ name: toolName, readOnly: tool.readOnly });
  });
  const input = record(item.transport);
  let transport: McpServerConfiguration['transport'];
  if (input.kind === 'stdio') {
    keys(input, ['kind', 'executable', 'args', 'cwd', 'environment', 'credentials']);
    const executable = text(input.executable);
    const cwd = text(input.cwd);
    if (!isAbsolute(executable) || !isAbsolute(cwd) || !Array.isArray(input.args) || input.args.length > 128) {
      throw new McpFailure('invalid-input');
    }
    const environment = stringMap(input.environment);
    const credentials = stringMap(input.credentials);
    if (Object.keys(credentials).some((key) => Object.hasOwn(environment, key)))
      throw new McpFailure('credential-collision');
    for (const key of [...Object.keys(environment), ...Object.keys(credentials)]) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/u.test(key)) throw new McpFailure('invalid-environment');
    }
    transport = { kind: 'stdio', executable, cwd, args: input.args.map(text), environment, credentials };
  } else if (input.kind === 'http') {
    keys(input, ['kind', 'url', 'headers', 'credentials']);
    const url = new URL(text(input.url));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash)
      throw new McpFailure('invalid-destination');
    const headers = stringMap(input.headers);
    const credentials = stringMap(input.credentials);
    const loopback =
      url.hostname === 'localhost' ||
      url.hostname === '[::1]' ||
      /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/u.test(url.hostname);
    if (url.protocol === 'http:' && Object.keys(credentials).length > 0 && !loopback)
      throw new McpFailure('invalid-destination');
    const names = new Set<string>();
    for (const [key, value] of [...Object.entries(headers), ...Object.entries(credentials)]) {
      const lower = key.toLowerCase();
      if (
        names.has(lower) ||
        !/^[a-zA-Z0-9-]+$/u.test(key) ||
        /[\r\n]/u.test(value) ||
        ['host', 'connection', 'content-length', 'transfer-encoding', 'cookie', 'origin'].includes(lower) ||
        lower.startsWith('mcp-') ||
        lower === 'content-type' ||
        lower === 'accept'
      )
        throw new McpFailure('invalid-header');
      names.add(lower);
    }
    if (Object.keys(headers).some((key) => /authorization|token|secret|api[-_]?key/iu.test(key)))
      throw new McpFailure('credential-placement');
    transport = { kind: 'http', url: url.href, headers, credentials };
  } else throw new McpFailure('invalid-transport');
  return { id, required: item.required, tools, transport };
}
export function failure(error: unknown): McpFailure {
  return error instanceof McpFailure ? error : new McpFailure('operation-failed');
}

/** HTTP trims space/tab at header edges; native history can JSON-encode tokens twice. */
export function credentialRedactionValues(credentials: Readonly<Record<string, string>>): readonly string[] {
  const secrets = new Set<string>();
  const trimHeader = (value: string) => value.replace(/^[ \t]+|[ \t]+$/gu, '');
  for (const raw of Object.values(credentials)) {
    for (const value of [raw, trimHeader(raw)]) {
      const bearer = /^Bearer[ \t]+(.+)$/iu.exec(value)?.[1];
      for (const token of [value, bearer, bearer === undefined ? undefined : trimHeader(bearer)]) {
        if (token === undefined || token === '') continue;
        let escaped = token;
        for (let depth = 0; depth < 3; depth++) {
          secrets.add(escaped);
          escaped = JSON.stringify(escaped).slice(1, -1);
        }
      }
    }
  }
  return [...secrets];
}

/** Shared lifetime/attempt bounds cover all tools; aggregate I/O bytes cover external MCP transports only. */
export class ToolAllowance {
  readonly limits: McpLimits;
  readonly deadline: number;
  private active = 0;
  private attempts = 0;
  private bytes = 0;
  private tools = 0;
  private catalog = 0;
  private readonly secrets = new Set<string>();
  private matcher: RegExp | undefined;
  constructor(limits: Partial<McpLimits> = {}) {
    record(limits);
    for (const [key, value] of Object.entries(limits)) {
      if (
        !Object.hasOwn(MCP_LIMITS, key) ||
        !Number.isSafeInteger(value) ||
        value <= 0 ||
        value > MCP_LIMITS[key as keyof McpLimits]
      )
        throw new McpFailure('invalid-limits');
    }
    this.limits = Object.freeze({ ...MCP_LIMITS, ...limits });
    this.deadline = performance.now() + this.limits.lifetimeMs;
  }
  check(): void {
    if (performance.now() >= this.deadline) throw new McpFailure('deadline');
  }
  begin(): () => void {
    this.check();
    if (this.active >= this.limits.concurrency) throw new McpFailure('busy');
    this.attempt();
    this.active++;
    return () => {
      this.active--;
    };
  }
  attempt(): void {
    this.check();
    if (this.attempts >= this.limits.attempts) throw new McpFailure('attempt-limit');
    this.attempts++;
  }
  chargeBytes(bytes: number): void {
    this.check();
    this.bytes += bytes;
    if (this.bytes > this.limits.transportBytes) throw new McpFailure('byte-limit');
  }
  chargeCatalog(bytes: number): void {
    this.check();
    this.tools++;
    this.catalog += bytes;
    if (this.tools > this.limits.tools || this.catalog > this.limits.catalogBytes)
      throw new McpFailure('catalog-limit');
  }
  register(credentials: Readonly<Record<string, string>>): void {
    for (const value of credentialRedactionValues(credentials)) this.secrets.add(value);
    this.matcher = undefined;
  }
  redact(value: unknown): unknown {
    if (typeof value === 'string') {
      if (this.secrets.size === 0) return value;
      if (this.matcher === undefined) {
        const literals = [...this.secrets]
          .sort((a, b) => b.length - a.length)
          .map((secret) => secret.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
        try {
          this.matcher = new RegExp(literals.join('|'), 'gu');
        } catch {
          throw new McpFailure('redaction-failed');
        }
      }
      const result = value.replace(this.matcher, '[REDACTED]');
      if (Buffer.byteLength(result) > this.limits.messageBytes) throw new McpFailure('byte-limit');
      return result;
    }
    if (Array.isArray(value)) return value.map((item) => this.redact(item));
    if (value !== null && typeof value === 'object') {
      const entries = new Map<string, unknown>();
      for (const [key, item] of Object.entries(value)) {
        const redactedKey = String(this.redact(key));
        if (entries.has(redactedKey)) throw new McpFailure('redaction-collision');
        entries.set(redactedKey, this.redact(item));
      }
      return Object.fromEntries(entries);
    }
    return value;
  }
  snapshot(): { readonly attempts: number; readonly bytes: number; readonly active: number } {
    return { attempts: this.attempts, bytes: this.bytes, active: this.active };
  }
}
