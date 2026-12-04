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

async function atomic(directory: string, name: string, text: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (Buffer.byteLength(text) > 16 * 1024 * 1024) throw new Error('Artifact byte limit');
  if ((await realpath(directory)) !== directory || !(await lstat(directory)).isDirectory())
    throw new Error('Unsafe artifact directory');
  const temporary = join(directory, '.review-' + randomUUID() + '.tmp');
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(text, { signal });
    signal.throwIfAborted();
    await link(temporary, join(directory, name));
  } finally {
    try {
      await handle.close();
    } finally {
      await unlink(temporary);
    }
  }
}
export class ReviewWriter {
  write(
    value: ReviewDocument,
    destination: ArtifactDestination,
    redaction: RedactionContext,
  ): Effect.Effect<ArtifactReferences, Error> {
    return Effect.tryPromise({
      try: async (signal) => {
        const { document, projection } = await validateReviewForPresentation(value, destination, redaction, signal);
        const output = resolve(destination.outputDirectory);
        const directory = join(output, 'reviews');
        await mkdir(directory, { mode: 0o700 });
        const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
        for (const record of document.records) await atomic(directory, record.fileId + '.json', json(record), signal);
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
        await atomic(directory, 'summary.json', json(summary), signal);
        await atomic(directory, 'review.json', json(document), signal);
        if (document.warmup !== null) await atomic(output, 'warmup.json', json(document.warmup), signal);
        // Presentation failures leave every completed authoritative JSON artifact intact.
        for (const record of document.records)
          await atomic(directory, record.fileId + '.md', formatFileRecord(projection, record.fileId), signal);
        const markdown = formatFileReview(projection);
        await atomic(directory, 'summary.md', markdown, signal);
        await atomic(directory, 'review.md', markdown, signal);
        const provenance = await createProvenance(output, signal);
        const allowance = new ToolAllowance();
        allowance.register(redaction.secrets);
        if (
          allowance.redact(provenance.text) !== provenance.text ||
          allowance.redact(provenance.sha256) !== provenance.sha256
        )
          throw new Error('Provenance metadata contains a selected credential');
        await atomic(directory, 'provenance.json', provenance.text, signal);
        return {
          directory,
          review: join(directory, 'review.json'),
          summary: join(directory, 'summary.json'),
          provenance: join(directory, 'provenance.json'),
          provenanceSha256: provenance.sha256,
          projection,
        };
      },
      catch: () => new Error('Review artifact validation or write failed'),
    });
  }
  read(_reference: ArtifactReference, _trust: ArtifactTrust): Effect.Effect<ReviewDocument, Error> {
    return Effect.fail(new Error('Not implemented: artifact replay'));
  }
}
