import type { BlockNode, DocumentItem } from '../types/document';

function score(text: string, query: string) {
  const value = text.normalize('NFKC').toLowerCase();
  if (value === query) return 0;
  const contiguous = value.indexOf(query);
  if (contiguous !== -1) return contiguous === 0 ? 1 : 2;
  let position = 0;
  for (const letter of query) {
    position = value.indexOf(letter, position);
    if (position === -1) return Infinity;
    position++;
  }
  return 3;
}

function* contents(blocks: BlockNode[]): Generator<string> {
  for (const block of blocks) {
    yield block.content || '';
    if (block.children) yield* contents(block.children);
  }
}

export function searchPages(documents: Record<string, DocumentItem>, input: string) {
  const query = input.trim().normalize('NFKC').toLowerCase();
  return Object.values(documents).filter(page => !page.isArchived).map(page => {
    let rank = query ? score(page.title, query) : 0, preview = '';
    for (const value of contents(page.blocks ?? [])) {
      if (!value) continue;
      if (!preview) preview = value;
      const contentRank = query ? score(value, query) + 2 : 0;
      if (contentRank < rank) { rank = contentRank; preview = value; }
    }
    return { page, rank, preview };
  }).filter(result => Number.isFinite(result.rank)).sort((a, b) => a.rank - b.rank);
}
