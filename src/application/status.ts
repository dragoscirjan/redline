/** Entrypoint capabilities, not claims about live-provider quality or publication. */
export interface ApplicationStatus {
  readonly version: string;
  readonly initiative: '4.0';
  readonly phase: 'local-review';
  readonly review: 'local-git';
  readonly modelRuntime: 'openai-chat-and-responses';
  readonly mcp: 'configured-local';
  readonly publication: 'not-implemented';
  readonly localExecutable: 'node-or-bun';
  readonly standaloneBinary: 'not-implemented';
  readonly docker: 'local-review-candidate';
}
export function applicationStatus(version: string): ApplicationStatus {
  return {
    version,
    initiative: '4.0',
    phase: 'local-review',
    review: 'local-git',
    modelRuntime: 'openai-chat-and-responses',
    mcp: 'configured-local',
    publication: 'not-implemented',
    localExecutable: 'node-or-bun',
    standaloneBinary: 'not-implemented',
    docker: 'local-review-candidate',
  };
}
