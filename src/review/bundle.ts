import { createHash } from 'node:crypto';
import { opendir, realpath } from 'node:fs/promises';
import type { ReviewEligibilityPolicyMetadata } from '../review-eligibility.ts';
import { safeCapturedPath } from '../revision-source/files.ts';
import { readCapturedText } from '../revision-source/files.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import type {
  AuthoritativeReviewContext,
  CapturedSource,
  FindingScope,
  ReviewFinding,
  SourceEvidence,
} from './types.ts';
export const REVIEW_BUNDLE_VERSION = 2 as const;
export const LEGACY_REVIEW_BUNDLE_VERSION = 1 as const;

const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_REVISIONS_BYTES = 1024;
const MAX_REVIEW_DIFF_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_REVIEW_DIFF_BYTES = 16 * 1024 * 1024;
const MAX_MANIFEST_FILES = 20_000;
const MAX_REPOSITORY_PATH_BYTES = 4_096;
const COMMIT_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const FILE_ID_PATTERN = /^\d{6}$/u;
const FILE_STATUSES = new Set(['A', 'M', 'D', 'R', 'C', 'T', 'U', 'X', 'B']);

export interface ReviewManifestFile {
  id: string;
  status: string;
  oldPath: string | null;
  newPath: string | null;
  similarity: number | null;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
  /** false marks files excluded from required review by trusted bundle policy. */
  reviewed: boolean;
  exclusionReason: string | null;
  diffFile: string;
  baseFile: string | null;
}

export interface ReviewManifest {
  version: typeof REVIEW_BUNDLE_VERSION | typeof LEGACY_REVIEW_BUNDLE_VERSION;
  base: string;
  head: string;
  eligibility: ReviewEligibilityPolicyMetadata;
  files: ReviewManifestFile[];
}

export interface ReviewBundle {
  root: string;
  sourceRoot: string;
  manifestPath: string;
  revisionsPath: string;
  instructionsPath: string | undefined;
  requirementsPath: string | undefined;
  summaryPath: string | undefined;
  commitsPath: string | undefined;
  manifest: ReviewManifest;
  readonly sourceHashes: ReadonlyMap<string, string>;
}

export function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertOnlyKeys(record: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const allowedKeys = new Set(allowed);
  const unknown = Object.keys(record).filter((key) => !allowedKeys.has(key));
  if (unknown.length > 0) throw new Error(`${label} contains unsupported fields`);
}

function requiredString(record: Record<string, unknown>, key: string, label: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${label}.${key} must be a non-empty string`);
  return value;
}

function nullableString(record: Record<string, unknown>, key: string, label: string): string | null {
  const value = record[key];
  if (value === null) return null;
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${label}.${key} must be a string or null`);
  return value;
}

function nullableNonNegativeInteger(record: Record<string, unknown>, key: string, label: string): number | null {
  const value = record[key];
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`${label}.${key} must be a non-negative integer or null`);
  }
  return value as number;
}

function validateRepositoryPath(value: string | null, label: string): void {
  if (value === null) return;
  if (value.includes('\0')) throw new Error(`${label} contains a NUL byte`);
  if (byteLength(value) > MAX_REPOSITORY_PATH_BYTES) throw new Error(`${label} exceeds the path byte limit`);
}

function parseEligibilityMetadata(value: unknown): ReviewEligibilityPolicyMetadata {
  if (!isRecord(value)) throw new Error('manifest.eligibility must be an object');
  assertOnlyKeys(
    value,
    ['version', 'source', 'path', 'digest', 'includeRules', 'excludeRules'],
    'manifest.eligibility',
  );
  if (value.version !== 1) throw new Error('manifest.eligibility uses an unsupported version');
  if (value.source !== 'built-in' && value.source !== 'trusted-base' && value.source !== 'trusted-workflow') {
    throw new Error('manifest.eligibility.source is unsupported');
  }
  const path = nullableString(value, 'path', 'manifest.eligibility');
  const digest = nullableString(value, 'digest', 'manifest.eligibility');
  if (digest !== null && !/^[0-9a-f]{64}$/u.test(digest)) {
    throw new Error('manifest.eligibility.digest must be a SHA-256 digest or null');
  }
  const includeRules = nullableNonNegativeInteger(value, 'includeRules', 'manifest.eligibility');
  const excludeRules = nullableNonNegativeInteger(value, 'excludeRules', 'manifest.eligibility');
  if (includeRules === null || excludeRules === null) {
    throw new Error('manifest.eligibility rule counts must be non-negative integers');
  }
  if (value.source === 'built-in' && (path !== null || digest !== null || includeRules !== 0 || excludeRules !== 0)) {
    throw new Error('built-in manifest eligibility metadata is inconsistent');
  }
  if (value.source === 'trusted-base' && path === null) {
    throw new Error('trusted-base manifest eligibility metadata requires a path');
  }
  if (value.source === 'trusted-workflow' && path !== null) {
    throw new Error('trusted-workflow manifest eligibility metadata cannot expose a host path');
  }
  return { version: 1, source: value.source, path, digest, includeRules, excludeRules };
}

export function parseReviewManifest(value: unknown): ReviewManifest {
  if (!isRecord(value)) throw new Error('manifest.json must contain an object');
  if (value.version !== LEGACY_REVIEW_BUNDLE_VERSION && value.version !== REVIEW_BUNDLE_VERSION) {
    throw new Error('manifest.json uses an unsupported version');
  }
  const legacy = value.version === LEGACY_REVIEW_BUNDLE_VERSION;
  assertOnlyKeys(
    value,
    legacy ? ['version', 'base', 'head', 'files'] : ['version', 'base', 'head', 'eligibility', 'files'],
    'manifest',
  );

  const base = requiredString(value, 'base', 'manifest');
  const head = requiredString(value, 'head', 'manifest');
  if (!COMMIT_PATTERN.test(base) || !COMMIT_PATTERN.test(head)) {
    throw new Error('manifest.json base and head must be full commit identifiers');
  }
  if (!Array.isArray(value.files)) throw new Error('manifest.files must be an array');
  if (value.files.length > MAX_MANIFEST_FILES) throw new Error('manifest.files exceeds the file-count limit');

  const eligibility = legacy
    ? { version: 1 as const, source: 'built-in' as const, path: null, digest: null, includeRules: 0, excludeRules: 0 }
    : parseEligibilityMetadata(value.eligibility);
  const seenIds = new Set<string>();
  const files = value.files.map((item, index): ReviewManifestFile => {
    const label = `manifest.files[${index}]`;
    if (!isRecord(item)) throw new Error(`${label} must be an object`);
    assertOnlyKeys(
      item,
      [
        'id',
        'status',
        'oldPath',
        'newPath',
        'similarity',
        'additions',
        'deletions',
        'binary',
        'diffFile',
        'baseFile',
        'reviewed',
        ...(legacy ? [] : ['exclusionReason']),
      ],
      label,
    );
    const id = requiredString(item, 'id', label);
    if (!FILE_ID_PATTERN.test(id) || seenIds.has(id)) throw new Error(`${label}.id must be a unique six-digit value`);
    seenIds.add(id);

    const status = requiredString(item, 'status', label);
    if (!FILE_STATUSES.has(status)) throw new Error(`${label}.status is unsupported`);
    const oldPath = nullableString(item, 'oldPath', label);
    const newPath = nullableString(item, 'newPath', label);
    validateRepositoryPath(oldPath, `${label}.oldPath`);
    validateRepositoryPath(newPath, `${label}.newPath`);
    if (oldPath === null && newPath === null) throw new Error(`${label} must identify at least one repository path`);

    const similarity = nullableNonNegativeInteger(item, 'similarity', label);
    if (similarity !== null && similarity > 100) throw new Error(`${label}.similarity cannot exceed 100`);
    const additions = nullableNonNegativeInteger(item, 'additions', label);
    const deletions = nullableNonNegativeInteger(item, 'deletions', label);
    if (typeof item.binary !== 'boolean') throw new Error(`${label}.binary must be a boolean`);
    if (item.reviewed !== undefined && typeof item.reviewed !== 'boolean') {
      throw new Error(`${label}.reviewed must be a boolean when present`);
    }
    const reviewed = item.reviewed ?? true;
    const exclusionReason = legacy
      ? reviewed
        ? null
        : item.binary
          ? 'binary diff; not reviewable as text'
          : 'excluded by legacy bundle policy'
      : nullableString(item, 'exclusionReason', label);
    if (reviewed && exclusionReason !== null)
      throw new Error(`${label}.exclusionReason must be null for reviewed files`);
    if (!reviewed && exclusionReason === null)
      throw new Error(`${label}.exclusionReason is required for excluded files`);

    const diffFile = requiredString(item, 'diffFile', label);
    if (diffFile !== `diffs/${id}.diff`) throw new Error(`${label}.diffFile does not match its file id`);
    const baseFile = nullableString(item, 'baseFile', label);
    if (baseFile !== null && baseFile !== `base-files/${id}`) {
      throw new Error(`${label}.baseFile does not match its file id`);
    }

    return {
      id,
      status,
      oldPath,
      newPath,
      similarity,
      additions,
      deletions,
      binary: item.binary,
      reviewed,
      exclusionReason,
      diffFile,
      baseFile,
    };
  });

  return { version: value.version, base, head, eligibility, files };
}

function parseRevisions(value: string): { base: string; head: string } {
  const entries = new Map<string, string>();
  for (const line of value.split(/\r?\n/u)) {
    if (!line) continue;
    const separator = line.indexOf('=');
    if (separator <= 0) throw new Error('revisions.txt is malformed');
    const key = line.slice(0, separator);
    const item = line.slice(separator + 1);
    if (entries.has(key)) throw new Error(`revisions.txt repeats ${key}`);
    entries.set(key, item);
  }
  if (entries.size !== 2 || !entries.has('base') || !entries.has('head')) {
    throw new Error('revisions.txt must contain only base and head');
  }
  const base = entries.get('base') as string;
  const head = entries.get('head') as string;
  if (!COMMIT_PATTERN.test(base) || !COMMIT_PATTERN.test(head)) {
    throw new Error('revisions.txt base and head must be full commit identifiers');
  }
  return { base, head };
}

export async function loadReviewBundle(capture: CapturedRevision, signal: AbortSignal): Promise<ReviewBundle> {
  const root = capture.reviewDirectory,
    sourceRoot = capture.sourceDirectory;
  const manifestText = await readCapturedText(root, 'manifest.json', MAX_MANIFEST_BYTES, signal);
  const manifest = parseReviewManifest(JSON.parse(manifestText));
  const revisions = parseRevisions(await readCapturedText(root, 'revisions.txt', MAX_REVISIONS_BYTES, signal));
  const snapshot = capture.contextSnapshot;
  if (
    snapshot === undefined ||
    manifest.base !== revisions.base ||
    manifest.head !== revisions.head ||
    manifest.base !== snapshot.base ||
    manifest.head !== snapshot.head
  )
    throw new Error('Capture identity mismatch');
  const sourceHashes = new Map<string, string>();
  sourceHashes.set(JSON.stringify(['manifest']), createHash('sha256').update(manifestText).digest('hex'));
  let bytes = 0;
  for (const file of manifest.files) {
    const diff = await readCapturedText(root, file.diffFile, MAX_REVIEW_DIFF_BYTES, signal);
    sourceHashes.set(JSON.stringify(['diff', file.id]), createHash('sha256').update(diff).digest('hex'));
    bytes += Buffer.byteLength(diff);
    if (bytes > MAX_TOTAL_REVIEW_DIFF_BYTES) throw new Error('Review diff byte limit');
  }
  let sourceBytes = 0,
    entries = 0;
  const inventory: string[] = [];
  if ((await realpath(sourceRoot)) !== sourceRoot) throw new Error('Unsafe captured source root');
  const hash = (text: string) => createHash('sha256').update(text).digest('hex');
  const visit = async (prefix: string, depth: number): Promise<void> => {
    if (depth > 32) throw new Error('Captured source depth limit');
    const directory = await opendir(prefix === '' ? sourceRoot : await safeCapturedPath(sourceRoot, prefix));
    for await (const entry of directory) {
      signal.throwIfAborted();
      if (++entries > 40000) throw new Error('Captured source entry limit');
      const path = prefix === '' ? entry.name : prefix + '/' + entry.name;
      if (entry.isDirectory()) await visit(path, depth + 1);
      else if (entry.isFile()) {
        inventory.push(path);
        try {
          const text = await readCapturedText(sourceRoot, path, 128 * 1024, signal, (bytes) => {
            sourceBytes += bytes;
            if (sourceBytes > 256 * 1024 * 1024) throw new Error('Captured source byte limit');
          });
          sourceHashes.set(JSON.stringify([manifest.head, path]), hash(text));
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof Error && 'code' in error && error.code === 'binary-source')) throw error;
        }
      } else throw new Error('Captured source contains a link or unsupported entry');
    }
  };
  await visit('', 0);
  sourceHashes.set(JSON.stringify(['inventory', manifest.head]), hash(JSON.stringify(inventory.sort())));
  let baseBytes = 0;
  for (const file of manifest.files)
    if (file.baseFile !== null) {
      try {
        const text = await readCapturedText(root, file.baseFile, 2 * 1024 * 1024, signal, (bytes) => {
          baseBytes += bytes;
          if (baseBytes > 256 * 1024 * 1024) throw new Error('Captured base byte limit');
        });
        sourceHashes.set(JSON.stringify([manifest.base, file.oldPath ?? file.newPath]), hash(text));
      } catch (error) {
        signal.throwIfAborted();
        if (!(
          error instanceof Error &&
          'code' in error &&
          ['ENOENT', 'source-byte-limit', 'binary-source'].includes(String(error.code))
        ))
          throw error;
      }
    }
  return {
    root,
    sourceRoot,
    sourceHashes,
    manifestPath: root + '/manifest.json',
    revisionsPath: root + '/revisions.txt',
    instructionsPath: undefined,
    requirementsPath: undefined,
    summaryPath: undefined,
    commitsPath: undefined,
    manifest,
  };
}
export function authorityDigest(context: AuthoritativeReviewContext): string {
  const sources = context.sources.filter(
    (source) => source.path === context.file.oldPath || source.path === context.file.newPath,
  );
  return createHash('sha256')
    .update(JSON.stringify({ diff: context.diff, sources }))
    .digest('hex');
}
export async function loadAuthoritativeContext(
  bundle: ReviewBundle,
  fileId: string,
  findingScope: FindingScope,
  findings: readonly ReviewFinding[],
  signal: AbortSignal,
  additionalEvidence: readonly SourceEvidence[] = [],
): Promise<AuthoritativeReviewContext> {
  const file = bundle.manifest.files.find((file) => file.id === fileId);
  if (file === undefined) throw new Error('Unknown captured file');
  const diff = await readCapturedText(bundle.root, file.diffFile, MAX_REVIEW_DIFF_BYTES, signal);
  if (createHash('sha256').update(diff).digest('hex') !== bundle.sourceHashes.get(JSON.stringify(['diff', fileId])))
    throw new Error('Captured diff changed');
  const sources: CapturedSource[] = [];
  let relatedBytes = 0;
  const add = async (revision: string, path: string, related: boolean): Promise<void> => {
    if (sources.some((source) => source.path === path && source.revision === revision)) return;
    if (revision !== bundle.manifest.base && revision !== bundle.manifest.head) return;
    const owner = bundle.manifest.files.find((candidate) => (candidate.oldPath ?? candidate.newPath) === path);
    if (revision === bundle.manifest.base && owner?.baseFile == null) return;
    const expected = bundle.sourceHashes.get(JSON.stringify([revision, path]));
    // Unavailable base text was never admitted as evidence; later changes to admitted bytes still fail closed.
    if (revision === bundle.manifest.base && expected === undefined) return;
    const text =
      revision === bundle.manifest.head
        ? await readCapturedText(bundle.sourceRoot, path, 128 * 1024, signal)
        : await readCapturedText(bundle.root, owner?.baseFile ?? '', 2 * 1024 * 1024, signal);
    if (expected === undefined || createHash('sha256').update(text).digest('hex') !== expected)
      throw new Error('Captured source changed');
    if (related) {
      const bytes = Buffer.byteLength(text);
      if (relatedBytes + bytes > 2 * 1024 * 1024) return;
      relatedBytes += bytes;
    }
    sources.push({ revision, path, text });
  };
  if (file.newPath !== null) await add(bundle.manifest.head, file.newPath, false);
  const basePath = file.oldPath ?? file.newPath;
  if (basePath !== null && file.baseFile !== null) await add(bundle.manifest.base, basePath, false);
  for (const evidence of [...findings.flatMap((finding) => finding.supportingEvidence), ...additionalEvidence]) {
    signal.throwIfAborted();
    try {
      await add(evidence.revision, evidence.path, true);
    } catch {
      signal.throwIfAborted();
    }
  }
  return { file, diff, findingScope, base: bundle.manifest.base, head: bundle.manifest.head, sources };
}
