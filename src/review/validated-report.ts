import { lstat, realpath } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { Effect } from 'effect';
import { ToolAllowance } from '../mcp/contracts.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import { authorityDigest, loadAuthoritativeContext, loadReviewBundle, type ReviewBundle } from './bundle.ts';
import { derivePullRequestVerdict } from './coverage.ts';
import { parseReviewDocument } from './document.ts';
import { validateImpact } from './impact.ts';
import { FileReviewValidator } from './report.ts';
import { synthesizeReview } from './synthesis.ts';
import type { FileReviewRecord, ReviewDocument } from './types.ts';

export interface ArtifactDestination {
  readonly outputDirectory: string;
  readonly capture: CapturedRevision;
  readonly bundle?: ReviewBundle;
}
export interface RedactionContext {
  readonly secrets: Readonly<Record<string, string>>;
}

const validated = Symbol('validated-review-projection');
export interface ValidatedReviewProjection {
  readonly [validated]: true;
}
export interface ReviewPresentation {
  readonly status: ReviewDocument['status'];
  readonly identity: ReviewDocument['identity'];
  readonly verdict: ReviewDocument['verdict'];
  readonly coverage: ReviewDocument['coverage'];
  readonly findings: ReviewDocument['findings'];
  readonly synthesis: ReviewDocument['synthesis'];
  readonly limitations: ReviewDocument['limitations'];
  readonly usage: ReviewDocument['usage'];
  readonly records: readonly Pick<
    FileReviewRecord,
    'fileId' | 'path' | 'outcome' | 'reason' | 'rejectedCandidates' | 'findings' | 'impactAnalysis' | 'attempts'
  >[];
}
const projections = new WeakMap<ValidatedReviewProjection, ReviewPresentation>();

function freeze(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
}

/** A schema parse or a copied handle cannot establish captured-source authority. */
export const readReviewProjection = Effect.fnUntraced(function* (projection: ValidatedReviewProjection) {
  const view = projections.get(projection);
  if (view === undefined) return yield* Effect.fail(new Error('Expected a core-validated review projection'));
  return view;
});

function redactDocument(value: ReviewDocument, redaction: RedactionContext): ReviewDocument {
  const allowance = new ToolAllowance();
  allowance.register(redaction.secrets);
  const plain = parseReviewDocument(JSON.parse(JSON.stringify(value)));
  const safeSuggestion = (finding: { readonly suggestion?: string | undefined }) => {
    if (finding.suggestion === undefined || allowance.redact(finding.suggestion) === finding.suggestion) return finding;
    // A redacted diff cannot faithfully replace the authoritative raw source span.
    return Object.fromEntries(Object.entries(finding).filter(([key]) => key !== 'suggestion'));
  };
  const document = parseReviewDocument(
    allowance.redact({
      ...plain,
      records: plain.records.map((record) => ({ ...record, findings: record.findings.map(safeSuggestion) })),
      findings: plain.findings.map(safeSuggestion),
    }),
  );
  return document;
}

const present = Effect.fnUntraced(function* (document: ReviewDocument) {
  const aggregate = document.records.flatMap((record) =>
    record.findings.map((finding) => ({ ...finding, triggerFileId: record.fileId, triggerPath: record.path })),
  );
  if (JSON.stringify(aggregate) !== JSON.stringify(document.findings))
    return yield* Effect.fail(new Error('Aggregate findings mismatch'));
  if (
    JSON.stringify(derivePullRequestVerdict(document.findings, document.coverage)) !==
      JSON.stringify(document.verdict) ||
    JSON.stringify(synthesizeReview(document.findings, document.synthesis.budgets)) !==
      JSON.stringify(document.synthesis)
  )
    return yield* Effect.fail(new Error('Review policy projection mismatch'));
  const view: ReviewPresentation = {
    status: document.status,
    identity: document.identity,
    verdict: document.verdict,
    coverage: document.coverage,
    findings: document.findings,
    synthesis: document.synthesis,
    limitations: document.limitations,
    usage: document.usage,
    records: document.records.map(
      ({ fileId, path, outcome, reason, rejectedCandidates, findings, impactAnalysis, attempts }) => ({
        fileId,
        path,
        outcome,
        reason,
        rejectedCandidates,
        findings,
        impactAnalysis,
        attempts,
      }),
    ),
  };
  freeze(view);
  const projection = Object.freeze({ [validated]: true as const });
  projections.set(projection, view);
  return { document, projection };
});

function validationError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Review validation failed');
}

/** Core-only validation and redaction. No formatter can create source authority. */
export const validateReviewForPresentation = Effect.fnUntraced(function* (
  value: ReviewDocument,
  destination: ArtifactDestination,
  redaction: RedactionContext,
) {
  const document = yield* Effect.try({ try: () => redactDocument(value, redaction), catch: validationError });
  const output = resolve(destination.outputDirectory),
    capture = destination.capture;
  if (
    output !== dirname(resolve(capture.reviewDirectory)) ||
    (yield* Effect.tryPromise(() => realpath(output))) !== output ||
    !(yield* Effect.tryPromise(() => lstat(output))).isDirectory()
  )
    return yield* Effect.fail(new Error('Unsafe artifact output'));
  for (const root of [capture.sourceDirectory, capture.repositoryDirectory])
    if (root !== undefined) {
      const rel = relative(yield* Effect.tryPromise(() => realpath(root)), output);
      if (rel === '' || (!rel.startsWith('..' + sep) && rel !== '..'))
        return yield* Effect.fail(new Error('Artifact output overlaps source'));
    }
  const loaded = yield* loadReviewBundle(capture);
  const bundle = destination.bundle ?? loaded;
  if (
    bundle.root !== loaded.root ||
    bundle.sourceRoot !== loaded.sourceRoot ||
    bundle.sourceHashes.get(JSON.stringify(['manifest'])) !== loaded.sourceHashes.get(JSON.stringify(['manifest']))
  )
    return yield* Effect.fail(new Error('Captured manifest changed'));
  const identity = capture.contextSnapshot;
  if (identity === undefined || JSON.stringify(document.identity) !== JSON.stringify(identity))
    return yield* Effect.fail(new Error('Artifact identity mismatch'));
  const eligible = bundle.manifest.files.filter((file) => file.reviewed);
  if (
    eligible.length !== document.records.length ||
    eligible.some((file, index) => file.id !== document.records[index]?.fileId)
  )
    return yield* Effect.fail(new Error('Artifact file coverage mismatch'));
  const validator = new FileReviewValidator();
  for (const record of document.records) {
    if (record.outcome === 'omitted' && record.sourceDigest === undefined && record.findings.length === 0) continue;
    const candidates = record.findings.map(
      ({ id: _id, suggestion: _suggestion, fixPrompt: _fixPrompt, ...finding }) => finding,
    );
    const context = yield* loadAuthoritativeContext(
      bundle,
      record.fileId,
      document.findingScope,
      candidates,
      record.impactAnalysis?.callers,
    );
    yield* Effect.gen(function* () {
      if (record.sourceDigest !== undefined && authorityDigest(context) !== record.sourceDigest)
        return yield* Effect.fail(new Error('Captured source changed before persistence'));
      if (record.outcome !== 'omitted' && record.sourceDigest === undefined)
        return yield* Effect.fail(new Error('Missing source provenance'));
      const impact = record.impactAnalysis;
      if (impact !== undefined)
        yield* Effect.try({
          try: () => validateImpact(impact, context, false, impact.indexQueryObserved),
          catch: validationError,
        });
      else if (record.outcome !== 'omitted') return yield* Effect.fail(new Error('Missing impact report'));
      for (const [index, candidate] of candidates.entries()) {
        const checked = yield* Effect.try({
          try: () => validator.validateFinding(candidate, context),
          catch: validationError,
        });
        const published = record.findings[index];
        if (published === undefined || checked.id !== published.id)
          return yield* Effect.fail(new Error('Finding identity mismatch'));
        if (published.suggestion !== undefined) {
          const revision = published.side === 'RIGHT' ? context.head : context.base;
          const path =
            published.side === 'RIGHT' ? context.file.newPath : (context.file.oldPath ?? context.file.newPath);
          const span = context.sources
            .find((source) => source.revision === revision && source.path === path)
            ?.text.split('\n')
            .slice(published.startLine - 1, published.endLine);
          const lines = published.suggestion.split('\n');
          if (
            span === undefined ||
            span.length > 200 ||
            Buffer.byteLength(span.join('\n')) > 16384 ||
            span.some((line, index) => lines[index] !== '-' + line) ||
            lines.slice(span.length).some((line) => !line.startsWith('+'))
          )
            return yield* Effect.fail(new Error('Replacement differs from the authoritative span'));
        }
      }
    });
  }
  return yield* present(document);
});
