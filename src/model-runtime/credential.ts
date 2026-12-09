/** Conservatively reject exposure or decoding work beyond a linear, input-sized allowance. */
export function exposesCredential(value: unknown, secret: string): boolean {
  // Callers supply byte-bounded JSON. Count it iteratively so deeply nested input needs no call stack.
  const original: unknown[] = [value];
  let work = 0;
  while (original.length > 0) {
    const item = original.pop();
    work++;
    if (typeof item === 'string') work += item.length;
    else if (Array.isArray(item)) {
      for (const child of item) original.push(child);
    } else if (item !== null && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        work += key.length + 1;
        original.push(child);
      }
    }
  }
  work *= 8;
  const pending: unknown[] = [value];
  const inspected = new Set<string>();
  while (pending.length > 0) {
    const item = pending.pop();
    work -= 1 + (typeof item === 'string' ? item.length : 0);
    // Absence is not certified when the allowance is exhausted. Never retain or replay that input.
    if (work < 0) return true;
    if (typeof item === 'string') {
      if (item.includes(secret)) return true;
      if (inspected.has(item)) continue;
      inspected.add(item);
      try {
        pending.push(JSON.parse(item));
      } catch {
        // Decode valid escape tokens independently of missing delimiters or unrelated syntax errors.
        const decoded = item.replace(
          /\\(?:["\\/bfnrt]|u[\da-fA-F]{4})/gu,
          (token) => JSON.parse(`"${token}"`) as string,
        );
        if (decoded !== item) pending.push(decoded);
      }
    } else if (Array.isArray(item)) {
      for (const child of item) pending.push(child);
    } else if (item !== null && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        pending.push(key, child);
      }
    }
  }
  return false;
}
