// Lowercase and drop spaces, hyphens and underscores, so "Tree-Nut", "tree nut" and "TREE_NUT" match.
export function compactKey(input: string): string {
  return input.toLowerCase().replace(/[\s_-]/g, "");
}
