// Tags containing `query`: the tag itself first, then those that start with it.
// Tags of equal rank keep their order (most used first).
export function matchTags(tags, query) {
  const q = query.toLowerCase();
  const rank = ({ tag }) => {
    if (tag === query) return 0;
    const t = tag.toLowerCase();
    return t === q ? 1 : t.startsWith(q) ? 2 : 3;
  };
  return tags.filter((t) => t.tag.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b));
}
