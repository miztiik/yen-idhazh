/** Do two rows hold the same cells, whatever order their cells were declared in? */

/** Compare cells as Python's `==` did: values by value, lists in order, objects by their names, and zero is minus zero. */
export function holdSameCells(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((cell, index) => holdSameCells(cell, right[index]));
  }
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
  const leftCells = left as Readonly<Record<string, unknown>>;
  const rightCells = right as Readonly<Record<string, unknown>>;
  const names = Object.keys(leftCells);
  return names.length === Object.keys(rightCells).length
    && names.every(name => Object.hasOwn(rightCells, name) && holdSameCells(leftCells[name], rightCells[name]));
}
