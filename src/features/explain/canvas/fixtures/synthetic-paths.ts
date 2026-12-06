/** A big repository: 25 packages of 40 modules each, files spread evenly. */
export function syntheticPaths(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) =>
      `pkg-${index % 25}/module-${Math.floor(index / 25) % 40}/file-${index}.ts`
  );
}
