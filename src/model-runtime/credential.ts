/** Inspect literal and JSON-encoded strings, including complete tokens in malformed JSON text. */
export function exposesCredential(value: unknown, secret: string): boolean {
  const pending: unknown[] = [value];
  const inspected = new Set<string>();
  while (pending.length > 0) {
    const item = pending.pop();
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
