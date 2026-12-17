/**
 * A small XML reader for the parts of an .xlsx file the planner needs (shared strings, styles,
 * workbook, worksheet). It stands in for the browser's DOMParser so the ingest engine also runs in
 * Node (tests, scripts). Elements are matched by local name, ignoring namespace prefixes, like
 * getElementsByTagNameNS('*', name).
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decode the five XML entities and numeric character references. */
export function decodeEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e) ? ENTITIES[e] : m;
  });
}

const localName = (qname) => { const i = qname.indexOf(':'); return i < 0 ? qname : qname.slice(i + 1); };

function parseAttrs(src) {
  const attrs = {};
  const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(src))) attrs[m[1]] = decodeEntities(m[3] !== undefined ? m[3] : m[4]);
  return attrs;
}

class XmlElement {
  constructor(name, attrs, parent) { this.name = name; this.local = localName(name); this.attrs = attrs; this.parent = parent; this.children = []; }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; }
  /** The value of a prefixed attribute by its local name, whatever the prefix (e.g. r:id). */
  getAttributeAnyPrefix(local) { for (const k of Object.keys(this.attrs)) if (k.includes(':') && localName(k) === local) return this.attrs[k]; return null; }
  /** All descendant elements with this local name, in document order. */
  find(local) {
    const out = [];
    const walk = (el) => { for (const c of el.children) if (typeof c !== 'string') { if (c.local === local) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  get textContent() { let s = ''; for (const c of this.children) s += typeof c === 'string' ? c : c.textContent; return s; }
}

/** Parse an XML document; returns a root element whose children are the top-level nodes. */
export function parseXml(text) {
  const root = new XmlElement('#document', {}, null);
  let cur = root, i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) { if (cur !== root) cur.children.push(decodeEntities(text.slice(i))); break; }
    if (lt > i && cur !== root) cur.children.push(decodeEntities(text.slice(i, lt)));
    if (text.startsWith('<!--', lt)) { const e = text.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    if (text.startsWith('<![CDATA[', lt)) { const e = text.indexOf(']]>', lt + 9); cur.children.push(text.slice(lt + 9, e < 0 ? n : e)); i = e < 0 ? n : e + 3; continue; }
    if (text[lt + 1] === '?' || text[lt + 1] === '!') { const e = text.indexOf('>', lt); i = e < 0 ? n : e + 1; continue; }
    // a tag: find its closing '>' outside quoted attribute values
    let j = lt + 1, q = '';
    for (; j < n; j++) { const ch = text[j]; if (q) { if (ch === q) q = ''; } else if (ch === '"' || ch === "'") q = ch; else if (ch === '>') break; }
    const body = text.slice(lt + 1, j);
    i = j + 1;
    if (body[0] === '/') { if (cur.parent) cur = cur.parent; continue; }
    const selfClose = body.endsWith('/');
    const inner = selfClose ? body.slice(0, -1) : body;
    const sp = inner.search(/\s/);
    const name = sp < 0 ? inner : inner.slice(0, sp);
    const el = new XmlElement(name, sp < 0 ? {} : parseAttrs(inner.slice(sp)), cur);
    cur.children.push(el);
    if (!selfClose) cur = el;
  }
  return root;
}
