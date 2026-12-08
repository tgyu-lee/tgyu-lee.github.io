interface MdastNode {
  type: string;
  children?: MdastNode[];
}

interface AstroVFile {
  data: { astro?: { frontmatter?: Record<string, unknown> } };
}

const hasMathNode = (node: MdastNode): boolean =>
  node.type === 'math' || node.type === 'inlineMath' || (node.children ?? []).some(hasMathNode);

/**
 * Runs after remark-math and flags posts that contain $…$ / $$…$$ math,
 * so the KaTeX stylesheet is only requested by pages that render math.
 * Read it via `remarkPluginFrontmatter.hasMath` from `render(entry)`.
 */
export function remarkHasMath() {
  return (tree: MdastNode, file: AstroVFile) => {
    if (!hasMathNode(tree)) return;
    const astro = (file.data.astro ??= {});
    (astro.frontmatter ??= {}).hasMath = true;
  };
}
