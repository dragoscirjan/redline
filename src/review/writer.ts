import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Effect } from 'effect';
import { ToolAllowance } from '../mcp/contracts.ts';
import { formatFileRecord, formatFileReview } from '../reporter/file/format.ts';
import { createProvenance } from './provenance.ts';
import type { ReviewDocument } from './types.ts';
import {
  validateReviewForPresentation,
  type ArtifactDestination,
  type RedactionContext,
  type ValidatedReviewProjection,
} from './validated-report.ts';
export type { ArtifactDestination, RedactionContext } from './validated-report.ts';
export type ArtifactReference = unknown;
export interface ArtifactReferences {
  readonly directory: string;
  readonly review: string;
  readonly summary: string;
  readonly provenance: string;
  readonly provenanceSha256: string;
  readonly projection: ValidatedReviewProjection;
}
export type ArtifactTrust = unknown;

const atomic = Effect.fnUntraced(function* (directory: string, name: string, text: string) {
  if (Buffer.byteLength(text) > 16 * 1024 * 1024) return yield* Effect.fail(new Error('Artifact byte limit'));
  if (
    (yield* Effect.tryPromise(() => realpath(directory))) !== directory ||
    !(yield* Effect.tryPromise(() => lstat(directory))).isDirectory()
  )
    return yield* Effect.fail(new Error('Unsafe artifact directory'));
  const temporary = join(directory, '.review-' + randomUUID() + '.tmp');
  yield* Effect.acquireUseRelease(
    Effect.tryPromise(() => open(temporary, 'wx', 0o600)),
    (handle) =>
      Effect.gen(function* () {
        yield* Effect.tryPromise((signal) => handle.writeFile(text, { signal }));
        yield* Effect.uninterruptible(Effect.tryPromise(() => link(temporary, join(directory, name))));
      }),
    (handle) =>
      Effect.tryPromise(() => handle.close()).pipe(Effect.onExit(() => Effect.tryPromise(() => unlink(temporary)))),
  );
});

export class ReviewWriter {
  write(
    value: ReviewDocument,
    destination: ArtifactDestination,
    redaction: RedactionContext,
  ): Effect.Effect<ArtifactReferences, Error> {
    return Effect.gen(function* () {
      const { document, projection } = yield* validateReviewForPresentation(value, destination, redaction);
      const output = resolve(destination.outputDirectory);
      const directory = join(output, 'reviews');
      yield* Effect.tryPromise(() => mkdir(directory, { mode: 0o700 }));
      const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
      for (const record of document.records) yield* atomic(directory, record.fileId + '.json', json(record));
      const summary = {
        version: 4,
        status: document.status,
        identity: document.identity,
        findings: document.findings.length,
        coverage: document.coverage,
        usage: document.usage,
        policy: document.policy,
        runtime: document.runtime,
        files: document.records.map((record) => ({
          fileId: record.fileId,
          path: record.path,
          outcome: record.outcome,
          findingCount: record.findings.length,
          impactAnalysis: record.impactAnalysis,
        })),
      };
      yield* atomic(directory, 'summary.json', json(summary));
      yield* atomic(directory, 'review.json', json(document));
      if (document.warmup !== null) yield* atomic(output, 'warmup.json', json(document.warmup));
      // Presentation failures leave every completed authoritative JSON artifact intact.
      for (const record of document.records)
        yield* atomic(directory, record.fileId + '.md', formatFileRecord(projection, record.fileId));
      const markdown = formatFileReview(projection);
      yield* atomic(directory, 'summary.md', markdown);
      yield* atomic(directory, 'review.md', markdown);
      const provenance = yield* createProvenance(output);
      const allowance = new ToolAllowance();
      allowance.register(redaction.secrets);
      if (
        allowance.redact(provenance.text) !== provenance.text ||
        allowance.redact(provenance.sha256) !== provenance.sha256
      )
        return yield* Effect.fail(new Error('Provenance metadata contains a selected credential'));
      yield* atomic(directory, 'provenance.json', provenance.text);
      return {
        directory,
        review: join(directory, 'review.json'),
        summary: join(directory, 'summary.json'),
        provenance: join(directory, 'provenance.json'),
        provenanceSha256: provenance.sha256,
        projection,
      };
    }).pipe(
      Effect.catchDefect(() => Effect.fail(new Error('Review artifact validation or write failed'))),
      Effect.mapError(() => new Error('Review artifact validation or write failed')),
    );
  }
  read(_reference: ArtifactReference, _trust: ArtifactTrust): Effect.Effect<ReviewDocument, Error> {
    return Effect.fail(new Error('Not implemented: artifact replay'));
  }
}
