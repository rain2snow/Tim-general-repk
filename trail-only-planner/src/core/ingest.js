/**
 * M1 IngestEngine: reads the LMS "Trail Only Preformatted Report" from .xlsx (a ZIP of XML parts,
 * inflated with the native DecompressionStream) or RFC-4180 .csv, then applies the strict 17-column
 * schema gate. Runs in the browser and in Node 18+.
 */
import { CANONICAL_HEADERS } from './constants.js';
import { parseXml } from './xml.js';

export const IngestEngine = {
  base64ToArrayBuffer(b64) { const bin = atob(b64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out.buffer; },
  isXlsxMagic(buffer) { if (!buffer || buffer.byteLength < 4) return false; const b = new Uint8Array(buffer, 0, 4); return b[0] === 0x50 && b[1] === 0x4B && b[2] === 0x03 && b[3] === 0x04; },
  async inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Browser lacks native DecompressionStream("deflate-raw").');
    const ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter(); w.write(compressedBytes); w.close();
    const reader = ds.readable.getReader(), chunks = []; let total = 0;
    while (true) { const { value, done } = await reader.read(); if (done) break; chunks.push(value); total += value.byteLength; }
    const merged = new Uint8Array(total); let off = 0; for (const c of chunks) { merged.set(c, off); off += c.byteLength; } return merged;
  },
  async readZipEntries(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer), view = new DataView(arrayBuffer);
    let eocdOffset = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) { if (view.getUint32(i, true) === 0x06054b50) { eocdOffset = i; break; } }
    if (eocdOffset < 0) throw new Error('Malformed .xlsx archive: EOCD not found.');
    const totalEntries = view.getUint16(eocdOffset + 10, true), cdOffset = view.getUint32(eocdOffset + 16, true), decoder = new TextDecoder('utf-8'), entries = new Map();
    let ptr = cdOffset;
    for (let idx = 0; idx < totalEntries; idx++) {
      if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) throw new Error('Malformed .xlsx Central Directory.');
      const method = view.getUint16(ptr + 10, true), compSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true), extraLen = view.getUint16(ptr + 30, true), commentLen = view.getUint16(ptr + 32, true);
      const localOff = view.getUint32(ptr + 42, true), fileName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      if (view.getUint32(localOff, true) !== 0x04034b50) throw new Error('Malformed .xlsx local header for ' + fileName);
      const dataStart = localOff + 30 + view.getUint16(localOff + 26, true) + view.getUint16(localOff + 28, true);
      entries.set(fileName, { method, slice: bytes.subarray(dataStart, dataStart + compSize) });
      ptr += 46 + nameLen + extraLen + commentLen;
    }
    async function getText(name) {
      const entry = entries.get(name); if (!entry) return null;
      if (entry.method === 0) return decoder.decode(entry.slice);
      if (entry.method === 8) return decoder.decode(await IngestEngine.inflateRaw(entry.slice));
      throw new Error('Unsupported ZIP method ' + entry.method);
    }
    return { entries, getText };
  },
  formatExcelSerialUTC(serial, withTime) {
    const d = new Date(Math.round((serial - 25569) * 1440) * 60000);
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0'), dd = String(d.getUTCDate()).padStart(2, '0'), yyyy = d.getUTCFullYear();
    return withTime ? `${mm}/${dd}/${yyyy} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` : `${mm}/${dd}/${yyyy}`;
  },
  xmlNodes(parent, localName) { return parent.find(localName); },
  colLettersToIndex(cellRef) {
    let idx = 0; for (let i = 0; i < cellRef.length; i++) { const c = cellRef.charCodeAt(i); if (c >= 65 && c <= 90) idx = idx * 26 + (c - 64); else if (c >= 97 && c <= 122) idx = idx * 26 + (c - 96); else break; } return idx - 1;
  },
  async parseXlsx(arrayBuffer) {
    const zip = await this.readZipEntries(arrayBuffer), sharedStrings = [];
    const ssXml = await zip.getText('xl/sharedStrings.xml');
    if (ssXml) {
      const siNodes = this.xmlNodes(parseXml(ssXml), 'si');
      for (let i = 0; i < siNodes.length; i++) { const tNodes = this.xmlNodes(siNodes[i], 't'); let acc = ''; for (let j = 0; j < tNodes.length; j++) acc += tNodes[j].textContent || ''; sharedStrings.push(acc); }
    }
    const dateStyleIndices = new Set(), stXml = await zip.getText('xl/styles.xml');
    if (stXml) {
      const stDoc = parseXml(stXml), customDateFmts = new Set();
      for (const nf of this.xmlNodes(stDoc, 'numFmt')) {
        const fmtId = parseInt(nf.getAttribute('numFmtId') || '', 10), code = (nf.getAttribute('formatCode') || '').replace(/\[[^\]]*\]/g, '').toLowerCase();
        if (Number.isFinite(fmtId) && /[ymdhs]/.test(code) && !/^general$/i.test(code)) customDateFmts.add(fmtId);
      }
      const cellXfsEls = this.xmlNodes(stDoc, 'cellXfs');
      if (cellXfsEls.length > 0) {
        const xfNodes = this.xmlNodes(cellXfsEls[0], 'xf');
        for (let i = 0; i < xfNodes.length; i++) { const nId = parseInt(xfNodes[i].getAttribute('numFmtId') || '0', 10); if ((nId >= 14 && nId <= 22) || (nId >= 45 && nId <= 47) || customDateFmts.has(nId)) dateStyleIndices.add(i); }
      }
    }
    let targetSheetPath = 'xl/worksheets/sheet1.xml';
    const wbXml = await zip.getText('xl/workbook.xml'), relsXml = await zip.getText('xl/_rels/workbook.xml.rels');
    if (wbXml && relsXml) {
      const wbDoc = parseXml(wbXml), relsDoc = parseXml(relsXml), relMap = new Map();
      for (const rel of this.xmlNodes(relsDoc, 'Relationship')) { const id = rel.getAttribute('Id'), tgt = rel.getAttribute('Target'); if (id && tgt) relMap.set(id, tgt.startsWith('/') ? tgt.slice(1) : (tgt.startsWith('xl/') ? tgt : 'xl/' + tgt)); }
      let firstResolved = null;
      for (const sh of this.xmlNodes(wbDoc, 'sheet')) {
        const name = (sh.getAttribute('name') || '').trim(), rId = sh.getAttribute('r:id') || sh.getAttributeAnyPrefix('id'), path = rId ? relMap.get(rId) : null;
        if (path && !firstResolved) firstResolved = path;
        if (path && name.replace(/\s+/g, '_').toLowerCase() === 'trail_only_preformatted_report') { targetSheetPath = path; break; }
      }
      if (!zip.entries.has(targetSheetPath) && firstResolved) targetSheetPath = firstResolved;
    }
    const sheetXml = await zip.getText(targetSheetPath); if (!sheetXml) throw new Error('Worksheet XML not found.');
    const rowNodes = this.xmlNodes(parseXml(sheetXml), 'row'), matrix = [];
    for (let r = 0; r < rowNodes.length; r++) {
      const cNodes = this.xmlNodes(rowNodes[r], 'c'), cells = []; let maxCol = 16;
      for (let c = 0; c < cNodes.length; c++) {
        const cEl = cNodes[c], ref = cEl.getAttribute('r') || '', colIdx = ref ? this.colLettersToIndex(ref) : c;
        if (colIdx > maxCol) maxCol = colIdx;
        const tAttr = cEl.getAttribute('t') || '', sAttr = parseInt(cEl.getAttribute('s') || '-1', 10); let val = '';
        if (tAttr === 's') { const v = this.xmlNodes(cEl, 'v'); if (v.length > 0) { const sIdx = parseInt(v[0].textContent || '', 10); val = Number.isFinite(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : ''; } }
        else if (tAttr === 'inlineStr') { for (const tn of this.xmlNodes(cEl, 't')) val += tn.textContent || ''; }
        else if (tAttr === 'b') { const v = this.xmlNodes(cEl, 'v'); val = v.length > 0 && v[0].textContent === '1' ? 'TRUE' : 'FALSE'; }
        else {
          const v = this.xmlNodes(cEl, 'v'), rawV = v.length > 0 ? (v[0].textContent || '') : '';
          if (r > 0 && (colIdx === 4 || colIdx === 9 || colIdx === 15 || dateStyleIndices.has(sAttr)) && tAttr !== 'str' && rawV !== '') {
            const num = Number(rawV); val = (Number.isFinite(num) && num > 40000) ? this.formatExcelSerialUTC(num, colIdx !== 15) : rawV;
          } else val = rawV;
        }
        cells.push({ colIdx, val });
      }
      const rowArr = new Array(maxCol + 1).fill(''); for (const item of cells) if (item.colIdx >= 0) rowArr[item.colIdx] = item.val;
      if (r === 0 || rowArr.some(v => v !== '')) matrix.push(rowArr);
    }
    return matrix;
  },
  parseCsv(text) {
    const clean = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text, rows = []; let row = [], field = '', inQuotes = false;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) { if (ch === '"') { if (clean[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; } else field += ch; }
      else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\r') { if (clean[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
        else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
        else field += ch;
      }
    }
    if (inQuotes) throw new Error('Malformed CSV: unclosed quoted string.');
    if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
    return rows.filter((r, idx) => idx === 0 || r.some(c => c.trim() !== ''));
  },
  validateSchema(matrix) {
    if (!matrix || matrix.length === 0) throw new Error('Schema Gate Rejected: File contains 0 rows.');
    const actual = matrix[0].map(h => String(h || '').trim().toUpperCase().replace(/\s+/g, ' '));
    const missing = CANONICAL_HEADERS.filter(h => !actual.includes(h)), unexpected = actual.filter(h => h !== '' && !CANONICAL_HEADERS.includes(h));
    if (actual.length !== CANONICAL_HEADERS.length || !CANONICAL_HEADERS.every((h, i) => actual[i] === h) || missing.length || unexpected.length) {
      throw new Error('Strict 17-Column Schema Mismatch — Load Aborted (live state preserved).' + (missing.length ? ' Missing: [' + missing.join(', ') + '].' : '') + (unexpected.length ? ' Unexpected: [' + unexpected.join(', ') + '].' : ''));
    }
    return matrix.slice(1).map(r => { const out = new Array(17).fill(''); for (let i = 0; i < 17; i++) out[i] = r[i] !== undefined ? String(r[i]) : ''; return out; });
  },
  async ingestBuffer(arrayBuffer) {
    const matrix = this.isXlsxMagic(arrayBuffer) ? await this.parseXlsx(arrayBuffer) : this.parseCsv(new TextDecoder('utf-8').decode(arrayBuffer));
    return { header: matrix[0], rows: this.validateSchema(matrix) };
  }
};

