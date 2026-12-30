"""HA-lists — Wikilink extraction for notes.

Supports Obsidian-style links:

- ``[[Title]]`` → (Title, 'wikilink')
- ``[[Title|alias]]`` → (Title, 'wikilink'); the alias is discarded.
- ``![[Title]]`` → (Title, 'embed')

Ignores matches inside code (see ``mask_code``). The returned list is
deduplicated while preserving first-seen order.
"""

from __future__ import annotations

import re

_LINK_RE = re.compile(r"(!?)\[\[([^\[\]\n|]+?)(?:\|[^\]\n]*)?\]\]")
# Quote and list markers a fence can stand behind.
_CONTAINER_RE = re.compile(r"(?:\s|>|(?:[-*+]|\d{1,9}[.)])(?=\s))*")
_FENCE_RE = re.compile(r"`{3,}(?=[^`]*$)|~{3,}")
_INLINE_CODE_RE = re.compile(r"(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)")


def _blank(text: str) -> str:
    # Newlines, because no link or tag can span one.
    return "\n" * len(text)


def mask_code(body: str) -> str:
    """``body`` with fenced blocks and inline code blanked out, at the same length."""
    if "`" not in body and "~~~" not in body:
        return body
    out: list[str] = []
    fence = ""
    quoted = False
    for line in body.splitlines(keepends=True):
        marker = _CONTAINER_RE.match(line)[0]
        if quoted and ">" not in marker:
            fence = ""  # the quote ended, and its code block with it
        if fence:
            text = line.lstrip("> \t" if quoted else None).strip()
            if len(text) >= len(fence) and not text.strip(fence[0]):
                fence = ""
        elif m := _FENCE_RE.match(line[len(marker):].strip()):
            fence = m[0]
            quoted = ">" in marker
        else:
            out.append(_INLINE_CODE_RE.sub(lambda m: _blank(m[0]), line))
            continue
        out.append(_blank(line))
    return "".join(out)


def extract_wikilinks(body: str) -> list[tuple[str, str]]:
    """Return ``[(target_title, link_type), ...]`` from ``body``.

    ``link_type`` is either ``'wikilink'`` or ``'embed'``. Order is preserved
    and duplicates (same target + kind) are dropped.
    """
    found: dict[tuple[str, str], None] = {}
    for m in _LINK_RE.finditer(mask_code(body or "")):
        # Drop an optional ``#Heading`` anchor so backlinks resolve to the
        # note as a whole. The anchor only matters for UI scroll.
        title = m[2].split("#", 1)[0].strip()
        if title:
            found[title, "embed" if m[1] else "wikilink"] = None
    return list(found)


def is_linkable(title: str) -> bool:
    """Whether ``[[title]]`` links to a note with this title."""
    return extract_wikilinks(f"[[{title}]]") == [(title, "wikilink")]


def rename_links(body: str, old_title: str, new_title: str) -> str:
    """Point the links to ``old_title`` at ``new_title``; labels and anchors stay."""
    old = old_title.strip().lower()
    out: list[str] = []
    last = 0
    for m in _LINK_RE.finditer(mask_code(body)):
        # An old title with a # in it was cut short by the parser: match it whole.
        target = m[2] if m[2].strip().lower() == old else m[2].split("#", 1)[0]
        if target.strip().lower() == old:
            out += body[last:m.start(2)], new_title
            last = m.start(2) + len(target)
    return "".join(out) + body[last:]
