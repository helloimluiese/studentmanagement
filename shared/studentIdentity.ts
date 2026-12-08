export function normalizeStudentIdentity(value: string | null | undefined): string {
  const number = value?.trim().toLowerCase() ?? "";
  return /^(?:n[ .\/-]?a|not applicable|unassigned|none|unknown|null|undefined|[.–—-]+|0)$/.test(number) ? "" : number;
}

export function reconcileStudents<T extends { id: number; studentNumber: string }>(rows: readonly T[]) {
  const identities = new Map<string, T>();
  const unidentified: T[] = [];
  for (const row of rows) {
    const identity = normalizeStudentIdentity(row.studentNumber);
    if (!identity) {
      unidentified.push(row);
      continue;
    }
    const current = identities.get(identity);
    if (!current || row.id > current.id) identities.set(identity, row);
  }
  return { rows: [...identities.values(), ...unidentified], duplicates: rows.length - identities.size - unidentified.length };
}
