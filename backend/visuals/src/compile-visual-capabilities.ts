/** Which declared chart forms have an implementation in this compiler? */
export const COMPILED_VISUAL_TYPES = [
  "bar", "dot", "slope", "line", "scatter", "bubble", "stacked_bar", "pie", "histogram",
] as const;
export type CompiledVisualType = typeof COMPILED_VISUAL_TYPES[number];

export function canCompileVisual(type: string | null): type is CompiledVisualType {
  return type !== null && (COMPILED_VISUAL_TYPES as readonly string[]).includes(type);
}
