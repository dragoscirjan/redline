// Authoritative unified-diff validation, adapted from the parked changed-line parser.
export interface ChangedLines {
  readonly left: ReadonlyMap<number, string>;
  readonly right: ReadonlyMap<number, string>;
  readonly contextLeft: ReadonlyMap<number, string>;
  readonly contextRight: ReadonlyMap<number, string>;
}
export function parseChangedLines(diff: string, label: string): ChangedLines {
  if (Buffer.byteLength(diff) > 2 * 1024 * 1024) throw new Error('Authoritative diff byte limit');
  const left = new Map<number, string>(),
    right = new Map<number, string>(),
    contextLeft = new Map<number, string>(),
    contextRight = new Map<number, string>();
  let oldLine = 0,
    newLine = 0,
    oldRemaining = 0,
    newRemaining = 0,
    lastOldEnd = 0,
    lastNewEnd = 0,
    inHunk = false,
    seenHunk = false;
  let header: string | undefined, deletedMode: string | undefined, addedMode: string | undefined;
  let blocks = 0,
    typeChangeStarted = false;
  const invalid = () => new Error(label + ' contains an invalid or truncated hunk');
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      if (inHunk || oldRemaining !== 0 || newRemaining !== 0) throw invalid();
      if (blocks === 0) header = raw;
      else if (blocks !== 1 || raw !== header || deletedMode === undefined || !seenHunk) throw invalid();
      blocks++;
      continue;
    }
    if (!inHunk && raw.startsWith('deleted file mode ')) {
      if (blocks !== 1) throw invalid();
      deletedMode = raw.slice('deleted file mode '.length);
      continue;
    }
    if (!inHunk && raw.startsWith('new file mode ') && blocks === 2) {
      addedMode = raw.slice('new file mode '.length);
      continue;
    }
    if (raw.startsWith('@@')) {
      if (oldRemaining !== 0 || newRemaining !== 0) throw invalid();
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/u.exec(raw);
      if (match === null) throw invalid();
      oldLine = Number(match[1]);
      oldRemaining = match[2] === undefined ? 1 : Number(match[2]);
      newLine = Number(match[3]);
      newRemaining = match[4] === undefined ? 1 : Number(match[4]);
      if (blocks === 2 && !typeChangeStarted) {
        const mode = /^(?:100644|100755|120000|160000)$/u;
        if (
          deletedMode === undefined ||
          addedMode === undefined ||
          !mode.test(deletedMode) ||
          !mode.test(addedMode) ||
          deletedMode.slice(0, 3) === addedMode.slice(0, 3) ||
          lastNewEnd !== 0 ||
          lastOldEnd === 0 ||
          oldLine !== 0 ||
          oldRemaining !== 0 ||
          newLine !== 1 ||
          newRemaining === 0
        )
          throw invalid();
        // Git emits separate deletion/addition blocks for one path's file-type transition.
        lastOldEnd = 0;
        lastNewEnd = 0;
        typeChangeStarted = true;
      }
      if (
        ![oldLine, newLine, oldRemaining, newRemaining, oldLine + oldRemaining, newLine + newRemaining].every(
          Number.isSafeInteger,
        ) ||
        (oldRemaining > 0 && oldLine < 1) ||
        (newRemaining > 0 && newLine < 1) ||
        oldLine < lastOldEnd ||
        newLine < lastNewEnd
      )
        throw invalid();
      lastOldEnd = oldLine + oldRemaining;
      lastNewEnd = newLine + newRemaining;
      inHunk = true;
      seenHunk = true;
      continue;
    }
    if (raw === '\\ No newline at end of file') continue;
    if (!inHunk) {
      if (
        seenHunk &&
        (raw.startsWith('+') || raw.startsWith('-')) &&
        !raw.startsWith('+++ ') &&
        !raw.startsWith('--- ')
      )
        throw invalid();
      continue;
    }
    const marker = raw[0],
      content = raw.slice(1);
    if (marker === ' ') {
      if (oldRemaining < 1 || newRemaining < 1) throw invalid();
      contextLeft.set(oldLine++, content);
      contextRight.set(newLine++, content);
      oldRemaining--;
      newRemaining--;
    } else if (marker === '-') {
      if (oldRemaining < 1) throw invalid();
      left.set(oldLine++, content);
      oldRemaining--;
    } else if (marker === '+') {
      if (newRemaining < 1) throw invalid();
      right.set(newLine++, content);
      newRemaining--;
    } else throw invalid();
    if (oldRemaining === 0 && newRemaining === 0) inHunk = false;
  }
  if (oldRemaining !== 0 || newRemaining !== 0 || (blocks === 2 && !typeChangeStarted)) throw invalid();
  return { left, right, contextLeft, contextRight };
}
