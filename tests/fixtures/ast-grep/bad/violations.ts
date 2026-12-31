// Negative fixture: violates no-any-or-weak-types, no-nested-ternary, no-excuse-comments, no-debug-artifacts, no-unfiltered-tenant-query
export function badAny(input: any): number {
  return Number(input);
}

export function badTernary(a: number): string {
  return a > 10 ? "high" : a > 0 ? "low" : "zero";
}

// TODO: fix this later without ticket
// @ts-ignore
// eslint-disable-next-line
export function badDebugAndQuery(db: { selectFrom: (t: string) => unknown }): unknown {
  console.log("debug leak");
  debugger;
  window.alert("alert leak");
  return (db as { selectFrom: (t: string) => { selectAll: () => { execute: () => unknown } } })
    .selectFrom("orders")
    .selectAll()
    .execute();
}

export const mockOrder = { id: "ord-1", total: 100 };

export const inlineMedia = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";

export function silentSwallow(fn: () => void): void {
  try {
    fn();
  } catch (_err) {}
}
