// 같은 필드에 새로 쓴 값은 유지하고, 이번 작업으로 바뀐 부분만 되돌린다.
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const keyed = rows => rows.every(x => record(x) && x.id);

export function revert(before, after, current) {
  if (equal(before, after)) return current;
  if (equal(current, after)) return before;
  if ([before, after, current].every(record)) {
    const out = { ...current };
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const value = revert(before[key], after[key], current[key]);
      if (value === undefined) delete out[key];
      else out[key] = value;
    }
    return out;
  }
  if ([before, after, current].every(Array.isArray) && [before, after, current].every(keyed)) {
    const byId = rows => new Map(rows.map(row => [row.id, row]));
    const old = byId(before), changed = byId(after), now = byId(current);
    const out = current.map(row => revert(old.get(row.id), changed.get(row.id), row)).filter(Boolean);
    for (const [i, row] of before.entries()) {
      if (!changed.has(row.id) && !now.has(row.id)) out.splice(i, 0, row);
    }
    return out;
  }
  return current;
}
