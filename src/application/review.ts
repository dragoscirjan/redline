import { Context, Effect, Layer } from 'effect';
import type { ValidatedReviewProjection } from '../review/validated-report.ts';

/** Select committed revisions or a working-tree snapshot without changing the repository. */
export type ReviewTarget =
  | { readonly kind: 'revision'; readonly head: string; readonly comparison: 'merge-base' | 'direct' }
  | { readonly kind: 'worktree'; readonly mode: 'staged' | 'unstaged' | 'all'; readonly untracked: boolean };

/** Model bindings, credentials and tool permissions belong to trusted service configuration. */
export interface ReviewRequest {
  readonly repository: string;
  readonly base: string;
  readonly target: ReviewTarget;
  readonly outputDirectory?: string;
}

/** Presentation observations only. Never include model prose, findings or raw failure details. */
export interface ReviewProgressFile {
  readonly fileId: string;
  readonly path: string;
}
export type ReviewProgressEvent =
  | { readonly kind: 'phase'; readonly phase: 'capture' | 'warmup' | 'review' | 'artifacts' }
  | { readonly kind: 'plan'; readonly files: readonly ReviewProgressFile[] }
  | ({ readonly kind: 'file-start' } & ReviewProgressFile)
  | ({ readonly kind: 'file'; readonly outcome: 'clean' | 'findings' | 'omitted' } & ReviewProgressFile);
export type ReviewProgressObserver = (event: ReviewProgressEvent) => void;

/** Return run state and artifact location; callers own presentation and exit-code mapping. */
export interface ReviewResult {
  readonly projection?: ValidatedReviewProjection;
  readonly provenanceSha256?: string;
  readonly status: 'completed' | 'incomplete' | 'failed' | 'cancelled' | 'deadline-exhausted';
  readonly outputDirectory?: string;
}

/** Coordinate one bounded review for CLI, Docker and RPC callers. */
export class ReviewApplication extends Context.Service<
  ReviewApplication,
  {
    readonly review: (request: ReviewRequest) => Effect.Effect<ReviewResult, Error>;
  }
>()('@dragoscirjan/redline/application/ReviewApplication') {
  static readonly layer = Layer.succeed(ReviewApplication, {
    review: (_request: ReviewRequest): Effect.Effect<ReviewResult, Error> => {
      // Executable entrypoints must provide createReviewLayer with explicit trusted dependencies.
      return Effect.fail(new Error('ReviewApplication requires trusted configuration'));
    },
  });
}
