#!/usr/bin/env python3
"""Local browser fixture. Rebuild with tools/test.sh to remove before release."""
from pathlib import Path
import re

site = Path('_site')
page = (site / 'posts/afsm-android-state-machine/index.html').read_text()
page, count = re.subn(
    r'(<code class="language-mermaid">).*?(</code>)',
    r'\1invalid-diagram-for-fallback-check\2', page, count=1, flags=re.S,
)
assert count == 1, 'Built Mermaid source not found'
fixture = '''<script>
const nativeMatchMedia = window.matchMedia.bind(window);
window.matchMedia = (query) => {
  const result = nativeMatchMedia(query);
  if (query === '(prefers-reduced-motion: reduce)') {
    Object.defineProperty(result, 'matches', { value: true });
  }
  return result;
};
</script><style>* { animation: none !important; transition: none !important; }</style>
'''
page = page.replace('<head>', '<head>' + fixture, 1)
(site / 'reading-check.html').write_text(page)
print('Local fixture: /reading-check.html (one intentional diagram failure, reduced motion)')
