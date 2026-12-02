const inlineTags = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'code', 'a', 'br', 'span']);
const skipContents = new Set(['script', 'style', 'template', 'svg', 'math', 'iframe', 'object', 'embed']);

function safeLink(value: string | null) {
  const href = value?.trim();
  return href && /^(https?:\/\/|mailto:|tel:|#|\/)/i.test(href) && !/[\u0000-\u001f\u007f<>"'\\]/.test(href) ? href : null;
}

/** CLI consumers have no DOM. Emit only known formatting tags and quoted, validated links. */
function formatWithoutDom(html: string) {
  const result: string[] = [];
  for (const part of html.split(/(<[^<>]*>)/)) {
    const tag = /^<(\/?)([a-z][a-z0-9]*)\b([^<>]*)>$/i.exec(part);
    if (!tag) { result.push(part.replace(/</g, '&lt;').replace(/>/g, '&gt;')); continue; }
    const name = tag[2].toLowerCase();
    if (!inlineTags.has(name)) continue;
    if (tag[1]) { result.push('</' + name + '>'); continue; }
    const href = name === 'a' ? safeLink(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag[3])?.slice(1).find(Boolean) ?? null) : null;
    if (href) result.push('<a href="' + href + '" target="_blank" rel="noopener noreferrer">');
    else result.push('<' + name + '>');
  }
  return result.join('');
}

export function sanitizeHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  if (typeof document === 'undefined') return formatWithoutDom(rawHtml);
  const template = document.createElement('template');
  template.innerHTML = rawHtml;
  const output = document.createElement('div');
  function copy(source: Node, target: Node, depth: number) {
    if (depth > 64) return;
    for (const child of Array.from(source.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        target.appendChild(document.createTextNode(child.textContent || ''));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const element = child as Element, name = element.localName.toLowerCase();
      if (skipContents.has(name)) continue;
      if (!inlineTags.has(name)) { copy(element, target, depth + 1); continue; }
      const clean = document.createElement(name);
      if (name === 'a') {
        const href = safeLink(element.getAttribute('href'));
        if (href) { clean.setAttribute('href', href); clean.setAttribute('target', '_blank'); clean.setAttribute('rel', 'noopener noreferrer'); }
        if (element.hasAttribute('title')) clean.title = element.getAttribute('title') || '';
      }
      if (name === 'span' && element.classList.contains('inline-code')) clean.className = 'inline-code';
      copy(element, clean, depth + 1);
      target.appendChild(clean);
    }
  }
  copy(template.content, output, 0);
  return output.innerHTML;
}
