# Recovery, message correlation, and harness validation

Load this reference when handling crashes, reconnections, planned worker replacements, out-of-order messages, or harness contract checks.

## Checkpoints and successor handoff

Checkpoint at major milestones and before planned handoff or replacement. Context telemetry is optional; never depend on it to checkpoint.

Record in each checkpoint:

- Completed work and explicit exclusions so successors do not redo finished steps.
- Partial changes, checks run with provenance, and artifact paths.
- Pending questions, uncertainties, remaining work, and the next wake-up event.

Rules for handoff and recovery:

- **Parent-only replacement:** Only the parent authorizes and launches a successor. Automatic worker relaunch is forbidden.
- **Planned replacement:** Request a checkpoint and worker return, confirm the writer has stopped, and account for its changes before transferring ownership.
- **Fresh successor brief:** Pass the concise checkpoint and source/artifact references, never the full transcript. Revalidate refs, files, permissions, limits, and dependencies before continuing.
- **Crash recovery:** A final handoff may not exist. Inspect actual files and state against the last valid checkpoint, exclude completed effects, and reconcile uncertain changes before resuming.
- **Reconnection:** Inspect recorded runs and state before launching any replacement.

## Message correlation

- Tag messages with message kind, assignment revision, run/target ID, request, evidence, uncertainty, and requested action. Reuse transport IDs.
- Separate **send**, **queue**, **consumption**, and **compliance**, and separate **stop request** from **stop settlement**. Verify actual effects separately from delivery.
- Reconcile duplicate, stale, or late messages against the current task record; they grant no new authority or ownership.
- Keep messages compact; store long logs in artifacts and expand any shorthand that could be misread.

## Harness contract validation

Static checks and basic smoke tests do not prove live orchestration behavior or runtime compatibility. Live fixtures and failure injection require separate owner authorization.

When validating a harness against this skill, test:

1. Ordinary async execution and completion delivery.
2. A denied or failed tool operation (pause and return to parent).
3. Changed direction mid-run with correlated parent-worker messages.
4. Writer cancellation with partial effects preserved.
5. Checkpoint and successor handoff without context telemetry.
6. Reconnection after completion notices expire.

Verify assignment authority, correlated replies, exclusive write ownership, parent-controlled recovery, and completed-work exclusions. Record runtime version, mode, effective limits, storage retention, and check statuses (`passed`, `failed`, `blocked`, or `unrun`).
