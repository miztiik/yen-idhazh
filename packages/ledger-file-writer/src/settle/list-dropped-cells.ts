/** Which cells did a dropped row fill that the kept row left empty? */

/** Empty is a missing cell, a null and the empty string: Python spelled a cell as text and asked whether the text was empty. */
const isFilled = (cell: unknown) => cell !== null && cell !== undefined && cell !== "";

/** In the dropped row's own column order. A zero, a false and an empty list are filled cells, as their Python spellings were. */
export function listDroppedCells(kept: object, dropped: object): string[] {
  const held = kept as Readonly<Record<string, unknown>>;
  return Object.entries(dropped)
    .filter(([name, cell]) => isFilled(cell) && !isFilled(held[name]))
    .map(([name]) => name);
}
