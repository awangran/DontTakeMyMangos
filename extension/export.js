// CSV, XLSX and ZIP writers. No libraries (the Web Store forbids remote code).
const enc = new TextEncoder();

function toCSV(rows) {
  const cell = v => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheets running text as a formula
    return `"${s.replace(/"/g, '""')}"`;
  };
  return enc.encode("\ufeff" + rows.map(r => r.map(cell).join(",")).join("\r\n"));
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(data) {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Uncompressed ("stored") zip; files = [{name, data: Uint8Array}]
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  const record = (size, fields) => {
    const v = new DataView(new ArrayBuffer(size));
    for (const [at, val, bytes] of fields) bytes === 2 ? v.setUint16(at, val, true) : v.setUint32(at, val, true);
    return new Uint8Array(v.buffer);
  };
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), len = f.data.length;
    parts.push(record(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x800, 2], [12, 33, 2], [14, crc, 4],
                           [18, len, 4], [22, len, 4], [26, name.length, 2]]), name, f.data);
    central.push(record(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [14, 33, 2], [16, crc, 4],
                             [20, len, 4], [24, len, 4], [28, name.length, 2], [42, offset, 4]]), name);
    offset += 30 + name.length + len;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = record(22, [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4]]);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

function toXLSX(rows) {
  const esc = s => String(s).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const cell = v => typeof v === "number"
    ? `<c><v>${v}</v></c>`
    : `<c t="inlineStr"><is><t xml:space="preserve">${esc(String(v ?? "").slice(0, 32000))}</t></is></c>`;
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = "http://schemas.openxmlformats.org";
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const file = (name, body) => ({ name, data: enc.encode(head + body) });
  const archive = zip([
    file("[Content_Types].xml", `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/></Types>`),
    file("_rels/.rels", `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    file("xl/workbook.xml", `<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="Library" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    file("xl/_rels/workbook.xml.rels", `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    file("xl/worksheets/sheet1.xml", `<worksheet xmlns="${ns}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><sheetData>${rows.map(r => `<row>${r.map(cell).join("")}</row>`).join("")}</sheetData></worksheet>`),
  ]);
  // An .xlsx is a zip inside; without its own type Chrome renames the download to .zip
  return new Blob([archive], { type: `${type}.sheet` });
}
