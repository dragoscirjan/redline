import { stripVTControlCharacters } from 'node:util';
import type { ModelRejection } from '../model-runtime/types.ts';

export function rejectionText(rejection: ModelRejection): string {
  return [
    `Rejection ${rejection.subcode}`,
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
export function boundedOutput(value: string): string {
  if (Buffer.byteLength(value) > 16 * 1024 * 1024) throw new Error('Review presentation byte limit');
  return value;
}
