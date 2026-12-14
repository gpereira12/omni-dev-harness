// Positive fixture: clean TypeScript with proper types, early returns, ticketed(SPEC-101), specific eslint-disable, and tenant_id filter
export function goodTypes(input: unknown): number {
  if (typeof input === "number") {
    return input;
  }
  return 0;
}

export function goodBranching(a: number): string {
  if (a > 10) return "high";
  if (a > 0) return "low";
  return "zero";
}

// TODO(SPEC-101): add metrics instrumentation
// @ts-expect-error -- intentional test for valid suppression
// eslint-disable-next-line no-unused-vars -- example
export async function goodTenantQuery(
  db: {
    selectFrom: (t: string) => {
      selectAll: () => {
        where: (col: string, op: string, val: string) => { execute: () => Promise<unknown[]> };
      };
    };
  },
  tenantId: string
): Promise<unknown[]> {
  return db.selectFrom("orders").selectAll().where("tenant_id", "=", tenantId).execute();
}
