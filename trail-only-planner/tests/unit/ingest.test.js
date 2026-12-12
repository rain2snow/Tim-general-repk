import { describe, it, expect } from 'vitest';
import { IngestEngine } from '../../src/core/ingest.js';
import { parseXml, decodeEntities } from '../../src/core/xml.js';
import { sample, sampleRows } from './helpers.js';

describe('xlsx and csv ingest', () => {
  it('reads the binary .xlsx sample cell for cell like the .csv', async () => {
    const x = await IngestEngine.ingestBuffer(IngestEngine.base64ToArrayBuffer(sample.xlsxBase64));
    expect(x.rows).toEqual(sampleRows());
    expect(x.rows).toHaveLength(112);
  });
  it('rejects a file with the wrong columns, keeping the reason', () => {
    expect(() => IngestEngine.validateSchema(IngestEngine.parseCsv('LOCOMOTIVE,LOCO TYPE\nCN2227,HHP\n'))).toThrow(/Missing: \[TAG/);
  });
  it('rejects an unclosed quote', () => expect(() => IngestEngine.parseCsv('LOCOMOTIVE\n"CN2227')).toThrow(/unclosed/));
  it('reads quoted commas, doubled quotes and CRLF', () => {
    expect(IngestEngine.parseCsv('a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
  });
  it('rejects a buffer that is not a ZIP as CSV schema, not a crash', async () => {
    await expect(IngestEngine.ingestBuffer(new TextEncoder().encode('hello\n1\n').buffer)).rejects.toThrow(/Schema/);
  });
});

describe('xml reader', () => {
  it('decodes entities and numeric references', () => expect(decodeEntities('a &amp; b &lt;c&gt; &#65;&#x42; &quot;q&apos;')).toBe('a & b <c> AB "q\''));
  it('finds elements by local name, with prefixes, self-closing tags and CDATA', () => {
    const doc = parseXml('<?xml version="1.0"?><x:root xmlns:x="u"><x:si><x:t>one</x:t><x:r><x:t xml:space="preserve"> two</x:t></x:r></x:si><x:si/><c r="B2" t="s"><v>1</v></c><t><![CDATA[a<b]]></t></x:root>');
    const si = doc.find('si');
    expect(si).toHaveLength(2);
    expect(si[0].find('t').map((t) => t.textContent).join('')).toBe('one two');
    expect(doc.find('c')[0].getAttribute('r')).toBe('B2');
    expect(doc.find('t').pop().textContent).toBe('a<b');
  });
  it('reads a prefixed attribute by local name (r:id)', () => {
    expect(parseXml('<sheet name="S" r:id="rId3"/>').find('sheet')[0].getAttributeAnyPrefix('id')).toBe('rId3');
  });
});
