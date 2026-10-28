// Just enough of DOMParser for the import pipeline to run under `node --test`:
// sanitizeRichHtml / htmlToPlain parse a <body> fragment, walk it and read innerHTML / textContent.
// Not a browser: no CSS, no scripts, lenient tag closing. Browser-only checks stay in *.browser.mjs.
import { decodeTextEntities, escapeHtml } from '../../src/shared/utils/richText.js';

const VOID = new Set(['br', 'img', 'hr', 'meta', 'link', 'input', 'wbr']);

class Node {
  constructor(nodeType, doc) { this.nodeType = nodeType; this.ownerDocument = doc; this.childNodes = []; this.parentNode = null; }
  appendChild(node) {
    if (node.nodeType === 11) { for (const c of [...node.childNodes]) this.appendChild(c); node.childNodes = []; return node; }
    if (node.parentNode) node.parentNode.childNodes = node.parentNode.childNodes.filter((c) => c !== node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((c) => c.textContent).join(''); }
  get innerHTML() { return this.childNodes.map(serialize).join(''); }
}

class Element extends Node {
  constructor(tag, doc) { super(1, doc); this.tagName = tag.toUpperCase(); this.localName = tag.toLowerCase(); this.attrs = new Map(); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  get outerHTML() { return serialize(this); }
}

function serialize(node) {
  if (node.nodeType === 3) return escapeHtml(node.nodeValue);
  if (node.nodeType !== 1) return node.childNodes?.map(serialize).join('') ?? '';
  const attrs = [...node.attrs].map(([k, v]) => ` ${k}="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
  if (VOID.has(node.localName)) return `<${node.localName}${attrs}>`;
  return `<${node.localName}${attrs}>${node.childNodes.map(serialize).join('')}</${node.localName}>`;
}

class Document extends Node {
  constructor() { super(9, null); this.body = new Element('body', this); }
  createElement(tag) { return new Element(tag, this); }
  createTextNode(text) { const t = new Node(3, this); t.nodeValue = String(text); return t; }
  createDocumentFragment() { return new Node(11, this); }
  querySelector() { return null; }
}

function parseHtml(html) {
  const doc = new Document();
  const stack = [doc.body];
  const top = () => stack[stack.length - 1];
  const source = String(html).replace(/^\s*<body[^>]*>/i, '').replace(/<\/body>\s*$/i, '');
  for (const tok of source.match(/<!--[\s\S]*?-->|<[^>]*>|[^<]+|</g) || []) {
    if (tok.startsWith('<!--')) continue;
    const m = tok.match(/^<\s*(\/)?\s*([a-zA-Z][\w-]*)([^>]*?)(\/)?\s*>$/);
    if (!m) { top().appendChild(doc.createTextNode(decodeTextEntities(tok))); continue; }
    const name = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.map((n) => n.localName).lastIndexOf(name);
      if (at > 0) stack.length = at;
      continue;
    }
    const el = doc.createElement(name);
    for (const a of m[3].matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      el.setAttribute(a[1].toLowerCase(), decodeTextEntities(a[2] ?? a[3] ?? a[4] ?? ''));
    }
    top().appendChild(el);
    if (!VOID.has(name) && !m[4]) stack.push(el);
  }
  return doc;
}

export function installMiniDom() {
  if (globalThis.DOMParser) return;
  globalThis.DOMParser = class { parseFromString(s) { return parseHtml(s); } };
}
