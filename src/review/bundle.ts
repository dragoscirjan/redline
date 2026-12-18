import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { Effect } from 'effect';
import type { ReviewEligibilityPolicyMetadata } from '../review-eligibility.ts';
import {
  MAX_CAPTURED_SOURCE_BYTES,
  forEachDirectoryEntry,
  readCapturedTextEffect,
  safeCapturedPathEffect,
} from '../revision-source/files.ts';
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

export const assertOnlyKeys = Effect.fnUntraced(function* (
  record: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): Effect.fn.Return<void, Error> {
  const allowedKeys = new Set(allowed);
  const unknown = Object.keys(record).filter((key) => !allowedKeys.has(key));
  if (unknown.length > 0) return yield* Effect.fail(new Error(`${label} contains unsupported fields`));
});
const requiredString = Effect.fnUntraced(function* (
  record: Record<string, unknown>,
  key: string,
  label: string,
): Effect.fn.Return<string, Error> {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0)
    return yield* Effect.fail(new Error(`${label}.${key} must be a non-empty string`));
  return value;
});
const nullableString = Effect.fnUntraced(function* (
  record: Record<string, unknown>,
  key: string,
  label: string,
): Effect.fn.Return<string | null, Error> {
  const value = record[key];
  if (value === null) return null;
  if (typeof value !== 'string' || value.length === 0)
    return yield* Effect.fail(new Error(`${label}.${key} must be a string or null`));
  return value;
});
const nullableNonNegativeInteger = Effect.fnUntraced(function* (
  record: Record<string, unknown>,
  key: string,
  label: string,
): Effect.fn.Return<number | null, Error> {
  const value = record[key];
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    return yield* Effect.fail(new Error(`${label}.${key} must be a non-negative integer or null`));
  }
  return value as number;
});
const validateRepositoryPath = Effect.fnUntraced(function* (
  value: string | null,
  label: string,
): Effect.fn.Return<void, Error> {
  if (value === null) return;
  if (value.includes('\0')) return yield* Effect.fail(new Error(`${label} contains a NUL byte`));
  if (byteLength(value) > MAX_REPOSITORY_PATH_BYTES)
    return yield* Effect.fail(new Error(`${label} exceeds the path byte limit`));
});
const parseEligibilityMetadata = Effect.fnUntraced(function* (
  value: unknown,
): Effect.fn.Return<ReviewEligibilityPolicyMetadata, Error> {
  if (!isRecord(value)) return yield* Effect.fail(new Error('manifest.eligibility must be an object'));
  yield* assertOnlyKeys(
    value,
    ['version', 'source', 'path', 'digest', 'includeRules', 'excludeRules'],
    'manifest.eligibility',
  );
  if (value.version !== 1) return yield* Effect.fail(new Error('manifest.eligibility uses an unsupported version'));
  if (value.source !== 'built-in' && value.source !== 'trusted-base' && value.source !== 'trusted-workflow') {
    return yield* Effect.fail(new Error('manifest.eligibility.source is unsupported'));
  }
  const path = yield* nullableString(value, 'path', 'manifest.eligibility');
  const digest = yield* nullableString(value, 'digest', 'manifest.eligibility');
  if (digest !== null && !/^[0-9a-f]{64}$/u.test(digest)) {
    return yield* Effect.fail(new Error('manifest.eligibility.digest must be a SHA-256 digest or null'));
  }
  const includeRules = yield* nullableNonNegativeInteger(value, 'includeRules', 'manifest.eligibility');
  const excludeRules = yield* nullableNonNegativeInteger(value, 'excludeRules', 'manifest.eligibility');
  if (includeRules === null || excludeRules === null) {
    return yield* Effect.fail(new Error('manifest.eligibility rule counts must be non-negative integers'));
  }
  if (value.source === 'built-in' && (path !== null || digest !== null || includeRules !== 0 || excludeRules !== 0)) {
    return yield* Effect.fail(new Error('built-in manifest eligibility metadata is inconsistent'));
  }
  if (value.source === 'trusted-base' && path === null) {
    return yield* Effect.fail(new Error('trusted-base manifest eligibility metadata requires a path'));
  }
  if (value.source === 'trusted-workflow' && path !== null) {
    return yield* Effect.fail(new Error('trusted-workflow manifest eligibility metadata cannot expose a host path'));
  }
  return { version: 1, source: value.source, path, digest, includeRules, excludeRules };
});
export const parseReviewManifest = Effect.fnUntraced(function* (
  value: unknown,
): Effect.fn.Return<ReviewManifest, Error> {
  if (!isRecord(value)) return yield* Effect.fail(new Error('manifest.json must contain an object'));
  if (value.version !== LEGACY_REVIEW_BUNDLE_VERSION && value.version !== REVIEW_BUNDLE_VERSION) {
    return yield* Effect.fail(new Error('manifest.json uses an unsupported version'));
  }
  const legacy = value.version === LEGACY_REVIEW_BUNDLE_VERSION;
  yield* assertOnlyKeys(
    value,
    legacy ? ['version', 'base', 'head', 'files'] : ['version', 'base', 'head', 'eligibility', 'files'],
    'manifest',
  );
  const base = yield* requiredString(value, 'base', 'manifest');
  const head = yield* requiredString(value, 'head', 'manifest');
  if (!COMMIT_PATTERN.test(base) || !COMMIT_PATTERN.test(head)) {
    return yield* Effect.fail(new Error('manifest.json base and head must be full commit identifiers'));
  }
  if (!Array.isArray(value.files)) return yield* Effect.fail(new Error('manifest.files must be an array'));
  if (value.files.length > MAX_MANIFEST_FILES)
    return yield* Effect.fail(new Error('manifest.files exceeds the file-count limit'));
  const eligibility = legacy
    ? { version: 1 as const, source: 'built-in' as const, path: null, digest: null, includeRules: 0, excludeRules: 0 }
    : yield* parseEligibilityMetadata(value.eligibility);
  const seenIds = new Set<string>();
  const files = yield* Effect.forEach(
    value.files,
    Effect.fnUntraced(function* (item, index): Effect.fn.Return<ReviewManifestFile, Error> {
      const label = `manifest.files[${index}]`;
      if (!isRecord(item)) return yield* Effect.fail(new Error(`${label} must be an object`));
      yield* assertOnlyKeys(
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
      const id = yield* requiredString(item, 'id', label);
      if (!FILE_ID_PATTERN.test(id) || seenIds.has(id))
        return yield* Effect.fail(new Error(`${label}.id must be a unique six-digit value`));
      seenIds.add(id);
      const status = yield* requiredString(item, 'status', label);
      if (!FILE_STATUSES.has(status)) return yield* Effect.fail(new Error(`${label}.status is unsupported`));
      const oldPath = yield* nullableString(item, 'oldPath', label);
      const newPath = yield* nullableString(item, 'newPath', label);
      yield* validateRepositoryPath(oldPath, `${label}.oldPath`);
      yield* validateRepositoryPath(newPath, `${label}.newPath`);
      if (oldPath === null && newPath === null)
        return yield* Effect.fail(new Error(`${label} must identify at least one repository path`));
      const similarity = yield* nullableNonNegativeInteger(item, 'similarity', label);
      if (similarity !== null && similarity > 100)
        return yield* Effect.fail(new Error(`${label}.similarity cannot exceed 100`));
      const additions = yield* nullableNonNegativeInteger(item, 'additions', label);
      const deletions = yield* nullableNonNegativeInteger(item, 'deletions', label);
      if (typeof item.binary !== 'boolean') return yield* Effect.fail(new Error(`${label}.binary must be a boolean`));
      if (item.reviewed !== undefined && typeof item.reviewed !== 'boolean') {
        return yield* Effect.fail(new Error(`${label}.reviewed must be a boolean when present`));
      }
      const reviewed = item.reviewed ?? true;
      const exclusionReason = legacy
        ? reviewed
          ? null
          : item.binary
            ? 'binary diff; not reviewable as text'
            : 'excluded by legacy bundle policy'
        : yield* nullableString(item, 'exclusionReason', label);
      if (reviewed && exclusionReason !== null)
        return yield* Effect.fail(new Error(`${label}.exclusionReason must be null for reviewed files`));
      if (!reviewed && exclusionReason === null)
        return yield* Effect.fail(new Error(`${label}.exclusionReason is required for excluded files`));
      const diffFile = yield* requiredString(item, 'diffFile', label);
      if (diffFile !== `diffs/${id}.diff`)
        return yield* Effect.fail(new Error(`${label}.diffFile does not match its file id`));
      const baseFile = yield* nullableString(item, 'baseFile', label);
      if (baseFile !== null && baseFile !== `base-files/${id}`) {
        return yield* Effect.fail(new Error(`${label}.baseFile does not match its file id`));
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
    }),
  );
  return { version: value.version, base, head, eligibility, files };
});
const parseRevisions = Effect.fnUntraced(function* (value: string): Effect.fn.Return<
  {
    base: string;
    head: string;
  },
  Error
> {
  const entries = new Map<string, string>();
  for (const line of value.split(/\r?\n/u)) {
    if (!line) continue;
    const separator = line.indexOf('=');
    if (separator <= 0) return yield* Effect.fail(new Error('revisions.txt is malformed'));
    const key = line.slice(0, separator);
    const item = line.slice(separator + 1);
    if (entries.has(key)) return yield* Effect.fail(new Error(`revisions.txt repeats ${key}`));
    entries.set(key, item);
  }
  if (entries.size !== 2 || !entries.has('base') || !entries.has('head')) {
    return yield* Effect.fail(new Error('revisions.txt must contain only base and head'));
  }
  const base = entries.get('base') as string;
  const head = entries.get('head') as string;
  if (!COMMIT_PATTERN.test(base) || !COMMIT_PATTERN.test(head)) {
    return yield* Effect.fail(new Error('revisions.txt base and head must be full commit identifiers'));
  }
  return { base, head };
});

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function byteBudget(label: string) {
  let total = 0;
  return (bytes: number) => {
    total += bytes;
    if (total > 256 * 1024 * 1024) throw new Error(`Captured ${label} byte limit`);
  };
}

export const loadReviewBundle = Effect.fnUntraced(function* (capture: CapturedRevision) {
  const { reviewDirectory: root, sourceDirectory: sourceRoot, contextSnapshot: snapshot } = capture;
  const manifestText = yield* readCapturedTextEffect(root, 'manifest.json', MAX_MANIFEST_BYTES);
  const manifestValue: unknown = yield* Effect.try(() => JSON.parse(manifestText));
  const manifest = yield* parseReviewManifest(manifestValue);
  const revisionText = yield* readCapturedTextEffect(root, 'revisions.txt', MAX_REVISIONS_BYTES);
  const revisions = yield* parseRevisions(revisionText);
  if (
    snapshot === undefined ||
    manifest.base !== revisions.base ||
    manifest.head !== revisions.head ||
    manifest.base !== snapshot.base ||
    manifest.head !== snapshot.head
  )
    return yield* Effect.fail(new Error('Capture identity mismatch'));
  const sourceHashes = new Map<string, string>();
  sourceHashes.set(JSON.stringify(['manifest']), hash(manifestText));
  let bytes = 0;
  for (const file of manifest.files) {
    const diff = yield* readCapturedTextEffect(root, file.diffFile, MAX_REVIEW_DIFF_BYTES);
    sourceHashes.set(JSON.stringify(['diff', file.id]), hash(diff));
    bytes += Buffer.byteLength(diff);
    if (bytes > MAX_TOTAL_REVIEW_DIFF_BYTES) return yield* Effect.fail(new Error('Review diff byte limit'));
  }
  const chargeSource = byteBudget('source');
  let entries = 0;
  const inventory: string[] = [];
  if ((yield* Effect.tryPromise(() => realpath(sourceRoot))) !== sourceRoot)
    return yield* Effect.fail(new Error('Unsafe captured source root'));
  const visit = (prefix: string, depth: number): Effect.Effect<void, Error> =>
    Effect.gen(function* () {
      if (depth > 32) return yield* Effect.fail(new Error('Captured source depth limit'));
      const full = prefix === '' ? sourceRoot : yield* safeCapturedPathEffect(sourceRoot, prefix);
      yield* forEachDirectoryEntry(
        full,
        Effect.fnUntraced(function* (entry) {
          if (++entries > 40000) return yield* Effect.fail(new Error('Captured source entry limit'));
          const path = prefix === '' ? entry.name : prefix + '/' + entry.name;
          if (entry.isDirectory()) yield* visit(path, depth + 1);
          else if (entry.isFile()) {
            inventory.push(path);
            const text = yield* readCapturedTextEffect(
              sourceRoot,
              path,
              MAX_CAPTURED_SOURCE_BYTES,
              undefined,
              chargeSource,
            ).pipe(
              Effect.catchIf(
                (error) => 'code' in error && error.code === 'binary-source',
                () => Effect.void,
              ),
            );
            if (text !== undefined) sourceHashes.set(JSON.stringify([manifest.head, path]), hash(text));
          } else return yield* Effect.fail(new Error('Captured source contains a link or unsupported entry'));
        }),
      );
    });
  yield* visit('', 0);
  sourceHashes.set(JSON.stringify(['inventory', manifest.head]), hash(JSON.stringify(inventory.sort())));
  const chargeBase = byteBudget('base');
  for (const file of manifest.files) {
    if (file.baseFile === null) continue;
    const text = yield* readCapturedTextEffect(root, file.baseFile, 2 * 1024 * 1024, undefined, chargeBase).pipe(
      Effect.catchIf(
        (error) => 'code' in error && ['ENOENT', 'source-byte-limit', 'binary-source'].includes(String(error.code)),
        () => Effect.void,
      ),
    );
    if (text !== undefined) sourceHashes.set(JSON.stringify([manifest.base, file.oldPath ?? file.newPath]), hash(text));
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
});

export function authorityDigest(context: AuthoritativeReviewContext): string {
  const sources = context.sources.filter(
    (source) => source.path === context.file.oldPath || source.path === context.file.newPath,
  );
  return createHash('sha256')
    .update(JSON.stringify({ diff: context.diff, sources }))
    .digest('hex');
}
export const loadAuthoritativeContext = Effect.fnUntraced(function* (
  bundle: ReviewBundle,
  fileId: string,
  findingScope: FindingScope,
  findings: readonly ReviewFinding[],
  additionalEvidence: readonly SourceEvidence[] = [],
) {
  const file = bundle.manifest.files.find((file) => file.id === fileId);
  if (file === undefined) return yield* Effect.fail(new Error('Unknown captured file'));
  const diff = yield* readCapturedTextEffect(bundle.root, file.diffFile, MAX_REVIEW_DIFF_BYTES);
  if (hash(diff) !== bundle.sourceHashes.get(JSON.stringify(['diff', fileId])))
    return yield* Effect.fail(new Error('Captured diff changed'));
  const sources: CapturedSource[] = [];
  let relatedBytes = 0;
  const add = Effect.fnUntraced(function* (revision: string, path: string, related: boolean) {
    if (sources.some((source) => source.path === path && source.revision === revision)) return;
    if (revision !== bundle.manifest.base && revision !== bundle.manifest.head) return;
    const owner = bundle.manifest.files.find((candidate) => (candidate.oldPath ?? candidate.newPath) === path);
    if (revision === bundle.manifest.base && owner?.baseFile == null) return;
    const expected = bundle.sourceHashes.get(JSON.stringify([revision, path]));
    // Unavailable base text was never admitted as evidence; later changes to admitted bytes still fail closed.
    if (revision === bundle.manifest.base && expected === undefined) return;
    const text =
      revision === bundle.manifest.head
        ? yield* readCapturedTextEffect(bundle.sourceRoot, path, MAX_CAPTURED_SOURCE_BYTES)
        : yield* readCapturedTextEffect(bundle.root, owner?.baseFile ?? '', 2 * 1024 * 1024);
    if (expected === undefined || hash(text) !== expected)
      return yield* Effect.fail(new Error('Captured source changed'));
    if (related) {
      const bytes = Buffer.byteLength(text);
      if (relatedBytes + bytes > 2 * 1024 * 1024) return;
      relatedBytes += bytes;
    }
    sources.push({ revision, path, text });
  });
  if (file.newPath !== null) yield* add(bundle.manifest.head, file.newPath, false);
  const basePath = file.oldPath ?? file.newPath;
  if (basePath !== null && file.baseFile !== null) yield* add(bundle.manifest.base, basePath, false);
  for (const evidence of [...findings.flatMap((finding) => finding.supportingEvidence), ...additionalEvidence]) {
    // Related evidence is optional. Never swallow fiber interruption.
    yield* Effect.ignore(add(evidence.revision, evidence.path, true));
  }
  return { file, diff, findingScope, base: bundle.manifest.base, head: bundle.manifest.head, sources };
});
