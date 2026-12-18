import { stripVTControlCharacters } from 'node:util';
import { Effect } from 'effect';
import type { ConversationToolDiagnostic, ModelRejection } from '../model-runtime/types.ts';

export function toolFailureText(tool: ConversationToolDiagnostic): string {
  const explanations: Partial<Record<ConversationToolDiagnostic['code'], string>> = {
    'invalid-input': 'The tool arguments do not match the required fields or types.',
    'invalid-line-range':
      'Use positive ordered line numbers that start within the file, except line 1 for an empty file.',
    'invalid-path': 'Use a capture-relative path without dot segments.',
    'invalid-file-id': 'Use a captured six-digit file ID.',
    'invalid-query': 'Use a nonempty single-line literal query.',
    'invalid-arguments': 'The arguments failed the selected tool schema.',
    'source-missing': 'The requested file is not present in the immutable capture.',
    'source-not-captured': 'The requested path was not part of the captured source.',
    'access-denied': 'The captured file could not be accessed.',
    'capture-changed': 'The immutable capture failed its integrity check.',
    'symlink-denied': 'The captured path contains a forbidden link.',
    'source-byte-limit': 'The requested source exceeds the read byte limit.',
    'binary-source': 'The requested source is not supported UTF-8 text.',
    deadline: 'The shared MCP runtime lifetime expired.',
    'byte-limit': 'The tool data exceeded a configured byte limit.',
    'attempt-limit': 'The shared MCP attempt allowance was exhausted.',
    busy: 'The MCP runtime could not admit another operation.',
    'invalid-session': 'The configured MCP session is no longer available.',
    'session-closed': 'The configured MCP session closed.',
    'transport-failed': 'The configured MCP transport failed.',
    'json-depth': 'The tool data exceeded the JSON nesting limit.',
    'operation-failed': 'The tool operation failed; raw error details are not retained.',
  };
  return `Tool ${tool.name} failed: ${tool.code}. ${explanations[tool.code] ?? 'The tool operation did not complete.'}`;
}

export function rejectionText(rejection: ModelRejection): string {
  return [
    `Rejection ${rejection.subcode}`,
    ...(rejection.missingProperty === undefined ? [] : [`missing property ${rejection.missingProperty}`]),
    ...(rejection.path === undefined ? [] : [`path ${rejection.path || '<root>'}`]),
    ...(rejection.schemaPath === undefined ? [] : [`schema ${rejection.schemaPath}`]),
    ...(rejection.keyword === undefined ? [] : [`rule ${rejection.keyword}`]),
  ].join('; ');
}

/** Adapted from the existing terminal reporter. Never interpret reviewed text as terminal commands. */
export function terminalText(value: string): string {
  return stripVTControlCharacters(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
}
export function markdownText(value: string): string {
  return terminalText(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/[\\`*_{}[\]()#+.!|-]/gu, '\\$&');
}
export function codeText(value: string): string {
  return value
    .split('\n')
    .map((line) => terminalText(line.replaceAll('\t', '    ')))
    .join('\n');
}
/** A longer fence prevents reviewed content from closing its quoted block. */
export function codeBlock(value: string, language = 'text'): string {
  const text = codeText(value);
  const longest = [...text.matchAll(/`+/gu)].reduce((length, match) => Math.max(length, match[0].length), 2);
  const fence = '`'.repeat(longest + 1);
  return fence + language + '\n' + text + '\n' + fence;
}
export function quotedText(value: string): string {
  return value
    .split('\n')
    .map((line) => ('> ' + markdownText(line)).trimEnd())
    .join('\n');
}
export const boundedOutput = Effect.fnUntraced(function* (value: string) {
  if (Buffer.byteLength(value) > 16 * 1024 * 1024)
    return yield* Effect.fail(new Error('Review presentation byte limit'));
  return value;
});
