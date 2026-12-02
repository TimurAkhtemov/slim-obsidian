"""The text of a recording's derived block, read generically.

SLIM files its notes about a recording inside a managed fence,
`<!-- slim:summary … -->` … `<!-- /slim:summary -->`, under `## SLIM notes`; a recording
filed earlier carries `## Facts` (list lines ending in `<!--q … -->` comments) or
`## Summary`. The copilot reads all three the same way. Stdlib only: `index` and `copilot`
import it, and `recorder` has its own, fuller pattern.
"""
import re

_BLOCK = re.compile(
    r"^<!-- slim:summary[^\n]*-->\n## (?:SLIM notes|Facts|Summary)\n+([\s\S]*?)\n<!-- /slim:summary -->",
    re.M)
_QUOTE = re.compile(r"[ \t]*<!--q\b.*?-->", re.S)


def block(note_text: str) -> str:
    """The first derived block's body, without its heading or `<!--q … -->` comments; "" when
    the note has none."""
    found = _BLOCK.search(note_text)
    return _QUOTE.sub("", found.group(1)).strip() if found else ""
