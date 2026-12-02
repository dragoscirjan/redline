import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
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
export type ArtifactReference = unknown;
export interface ArtifactReferences {
  readonly directory: string;
  readonly review: string;
  readonly summary: string;
}
export interface ArtifactDestination {
  readonly outputDirectory: string;
  readonly capture: CapturedRevision;
  readonly bundle?: ReviewBundle;
}
export type ArtifactTrust = unknown;
export interface RedactionContext {
  readonly secrets: Readonly<Record<string, string>>;
}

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
function markdownText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/[\\`*_{}[\]()#+.!|-]/gu, '\\$&');
}
function codeBlock(value: string): string {
  const longest = [...value.matchAll(/`+/gu)].reduce((length, match) => Math.max(length, match[0].length), 2);
  const fence = '`'.repeat(longest + 1);
  return fence + 'text\n' + value + '\n' + fence + '\n';
}
function impactMarkdown(record: FileReviewRecord): string {
  const impact = record.impactAnalysis;
  if (impact === undefined) return 'Impact report: unavailable\n';
  return `Model-reported impact: ${impact.status}\n\n${markdownText(impact.summary)}\n\n${markdownText(impact.limitation)}\n\nSelected index query observed: ${impact.indexQueryObserved}\n`;
}
function markdown(document: ReviewDocument): string {
  const lines = [
    '# Local review',
    '',
    `Status: ${document.status}`,
    `Verdict: ${document.verdict.status}`,
    `Base: ${document.identity.base}`,
    `Head: ${document.identity.head}`,
    `Reviewed files: ${document.coverage.reviewedFiles}`,
    `Omitted files: ${document.coverage.omittedFiles}`,
    `Findings: ${document.findings.length}`,
    '',
  ];
  for (const finding of document.findings)
    lines.push(
      `## ${finding.severity}: ${markdownText(finding.title)}`,
      '',
      `${markdownText(finding.triggerPath)}:${finding.startLine}-${finding.endLine}`,
      '',
      markdownText(finding.impact),
      '',
      markdownText(finding.fix),
      '',
    );
  for (const record of document.records)
    lines.push('## File impact: ' + markdownText(record.path), '', impactMarkdown(record), '');
  for (const limitation of document.limitations) lines.push('- ' + markdownText(limitation.message));
  return lines.join('\n') + '\n';
}
export class ReviewWriter {
  write(
    value: ReviewDocument,
    destination: ArtifactDestination,
    redaction: RedactionContext,
  ): Effect.Effect<ArtifactReferences, Error> {
    return Effect.tryPromise({
      try: async (signal) => {
        const allowance = new ToolAllowance();
        allowance.register(redaction.secrets);
        const plain = parseReviewDocument(JSON.parse(JSON.stringify(value)));
        const safeSuggestion = (finding: { readonly suggestion?: string | undefined }) => {
          if (finding.suggestion === undefined || allowance.redact(finding.suggestion) === finding.suggestion)
            return finding;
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
        const output = resolve(destination.outputDirectory),
          capture = destination.capture;
        if (
          output !== dirname(resolve(capture.reviewDirectory)) ||
          (await realpath(output)) !== output ||
          !(await lstat(output)).isDirectory()
        )
          throw new Error('Unsafe artifact output');
        for (const root of [capture.sourceDirectory, capture.repositoryDirectory])
          if (root !== undefined) {
            const rel = relative(await realpath(root), output);
            if (rel === '' || (!rel.startsWith('..' + sep) && rel !== '..'))
              throw new Error('Artifact output overlaps source');
          }
        const loaded = await loadReviewBundle(capture, signal);
        const bundle = destination.bundle ?? loaded;
        if (
          bundle.root !== loaded.root ||
          bundle.sourceRoot !== loaded.sourceRoot ||
          bundle.sourceHashes.get(JSON.stringify(['manifest'])) !==
            loaded.sourceHashes.get(JSON.stringify(['manifest']))
        )
          throw new Error('Captured manifest changed');
        const identity = capture.contextSnapshot;
        if (identity === undefined || JSON.stringify(document.identity) !== JSON.stringify(identity))
          throw new Error('Artifact identity mismatch');
        const eligible = bundle.manifest.files.filter((file) => file.reviewed);
        if (
          eligible.length !== document.records.length ||
          eligible.some((file, index) => file.id !== document.records[index]?.fileId)
        )
          throw new Error('Artifact file coverage mismatch');
        const validator = new FileReviewValidator();
        for (const record of document.records) {
          signal.throwIfAborted();
          if (record.outcome === 'omitted' && record.sourceDigest === undefined && record.findings.length === 0)
            continue;
          const candidates = record.findings.map(
            ({ id: _id, suggestion: _suggestion, fixPrompt: _fixPrompt, ...finding }) => finding,
          );
          const context = await loadAuthoritativeContext(
            bundle,
            record.fileId,
            document.findingScope,
            candidates,
            signal,
            record.impactAnalysis?.callers,
          );
          if (record.sourceDigest !== undefined && authorityDigest(context) !== record.sourceDigest)
            throw new Error('Captured source changed before persistence');
          if (record.outcome !== 'omitted' && record.sourceDigest === undefined)
            throw new Error('Missing source provenance');
          if (record.impactAnalysis !== undefined)
            validateImpact(record.impactAnalysis, context, false, record.impactAnalysis.indexQueryObserved);
          else if (record.outcome !== 'omitted') throw new Error('Missing impact report');
          for (const [index, candidate] of candidates.entries()) {
            const checked = validator.validateFinding(candidate, context);
            const published = record.findings[index];
            if (published === undefined || checked.id !== published.id) throw new Error('Finding identity mismatch');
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
                throw new Error('Replacement differs from the authoritative span');
            }
          }
        }
        const aggregate = document.records.flatMap((record) =>
          record.findings.map((finding) => ({ ...finding, triggerFileId: record.fileId, triggerPath: record.path })),
        );
        if (JSON.stringify(aggregate) !== JSON.stringify(document.findings))
          throw new Error('Aggregate findings mismatch');
        if (
          JSON.stringify(derivePullRequestVerdict(document.findings, document.coverage)) !==
            JSON.stringify(document.verdict) ||
          JSON.stringify(synthesizeReview(document.findings, document.synthesis.budgets)) !==
            JSON.stringify(document.synthesis)
        )
          throw new Error('Review policy projection mismatch');
        const directory = join(output, 'reviews');
        await mkdir(directory, { mode: 0o700 });
        const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
        for (const record of document.records) {
          await atomic(directory, record.fileId + '.json', json(record), signal);
          await atomic(
            directory,
            record.fileId + '.md',
            `# ${markdownText(record.path)}\n\nOutcome: ${record.outcome}\n\n` +
              impactMarkdown(record) +
              '\n' +
              record.findings.map((finding) => codeBlock(finding.fixPrompt)).join('\n\n') +
              '\n',
            signal,
          );
        }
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
        await atomic(directory, 'summary.md', markdown(document), signal);
        await atomic(directory, 'review.json', json(document), signal);
        await atomic(directory, 'review.md', markdown(document), signal);
        if (document.warmup !== null) await atomic(output, 'warmup.json', json(document.warmup), signal);
        return { directory, review: join(directory, 'review.json'), summary: join(directory, 'summary.json') };
      },
      catch: () => new Error('Review artifact validation or write failed'),
    });
  }
  read(_reference: ArtifactReference, _trust: ArtifactTrust): Effect.Effect<ReviewDocument, Error> {
    return Effect.fail(new Error('Not implemented: artifact replay'));
  }
}
