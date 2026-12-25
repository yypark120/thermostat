import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { htmlToText, docxToText, wordXmlToText, pdfItemsToLines, decodeEntities } from '../extension/text.js';

function zipOne(name, content, { stored = false } = {}) {
  const data = Buffer.from(content);
  const comp = stored ? data : deflateRawSync(data);
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(stored ? 0 : 8, 8);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(stored ? 0 : 8, 10);
  central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  const cdOffset = local.length + nameBuf.length + comp.length;
  eocd.writeUInt32LE(central.length + nameBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return new Uint8Array(Buffer.concat([local, nameBuf, comp, central, nameBuf, eocd]));
}

test('entities decode', () => {
  assert.equal(decodeEntities('A &amp; B&nbsp;&#8211; C &#x41;'), 'A & B – C A');
});

test('htmlToText keeps paragraphs and puts a table row on one line', () => {
  const html = '<h2>Schedule</h2><p>Welcome&nbsp;back.</p><table><tr><td>Sep 18</td><td>Homework 2 due</td><td>5%</td></tr><tr><td>Oct 20</td><td>Midterm</td><td>25%</td></tr></table><script>x()</script>';
  assert.equal(htmlToText(html), 'Schedule\nWelcome back.\nSep 18\tHomework 2 due\t5%\nOct 20\tMidterm\t25%');
});

test('wordXmlToText joins table cells with tabs and keeps paragraphs apart', () => {
  const xml = '<w:body><w:p><w:r><w:t>Due Dates</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Oct 5</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Paper 1</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>Done</w:t></w:r></w:p></w:body>';
  assert.equal(wordXmlToText(xml), 'Due Dates\nOct 5\tPaper 1\nDone');
});

test('docxToText reads a deflated and a stored zip entry', async () => {
  const xml = '<w:document><w:body><w:p><w:r><w:t>Final exam Dec 17</w:t></w:r></w:p></w:body></w:document>';
  assert.equal(await docxToText(zipOne('word/document.xml', xml)), 'Final exam Dec 17');
  assert.equal(await docxToText(zipOne('word/document.xml', xml, { stored: true })), 'Final exam Dec 17');
  await assert.rejects(docxToText(zipOne('other.xml', xml)), /document\.xml/);
  await assert.rejects(docxToText(new Uint8Array([1, 2, 3, 4])), /zip/i);
});

test('pdfItemsToLines groups by line, orders left to right, and turns wide gaps into tabs', () => {
  const it = (str, x, y, width = str.length * 5) => ({ str, transform: [1, 0, 0, 1, x, y], width });
  const items = [
    it('Homework 2', 100, 500), it('Sep 18', 300, 500.5), it('5%', 400, 499),
    it('Syllabus', 50, 700),
    it('Midterm', 100, 480), it(' exam', 135, 480),
  ];
  assert.deepEqual(pdfItemsToLines(items), ['Syllabus', 'Homework 2\tSep 18\t5%', 'Midterm exam']);
});

test('a numeric entity past the end of Unicode is left as written', () => {
  assert.equal(htmlToText('a &#99999999; b &#x110000; c &#x41; &#66;'), 'a &#99999999; b &#x110000; c A B');
});
