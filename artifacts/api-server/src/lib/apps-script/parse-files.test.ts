import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { parseReferenceFiles } from "./parse-files";

function upload(originalname: string, buffer: Buffer): Express.Multer.File {
  return {
    originalname, buffer, fieldname: "files", encoding: "7bit",
    mimetype: "application/octet-stream", size: buffer.length,
    stream: Readable.from(buffer), destination: "", filename: "", path: "",
  };
}

test("SheetJS is on the official release fixing both reported advisories", () => {
  assert.equal(XLSX.version, "0.20.3");
});

for (const bookType of ["xlsx", "xls"] as const) {
  test(`${bookType} references retain worksheet names, tables and Unicode`, async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ["Item", "Quantity"], ["Café", 3], ["Equipment", 10],
    ]), "Inventory");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ["Team"], ["Studio"],
    ]), "People");
    const buffer = XLSX.write(workbook, { type: "buffer", bookType }) as Buffer;
    const parsed = await parseReferenceFiles([upload(`reference.${bookType}`, buffer)]);
    assert.match(parsed, /Worksheet: Inventory/);
    assert.match(parsed, /Café,3/);
    assert.match(parsed, /Worksheet: People/);
    assert.match(parsed, /Studio/);
  });
}

test("CSV and TXT reference extraction remains available", async () => {
  const parsed = await parseReferenceFiles([
    upload("inventory.csv", Buffer.from("Item,Quantity\nCamera,2")),
    upload("brief.txt", Buffer.from("A reference brief")),
  ]);
  assert.match(parsed, /Camera,2/);
  assert.match(parsed, /A reference brief/);
});

test("DOCX extraction works without Mammoth's unused CLI dependency", async () => {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file("word/document.xml", '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Café equipment instructions</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Camera</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>');
  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  const parsed = await parseReferenceFiles([upload("reference.docx", buffer)]);
  assert.match(parsed, /Café equipment instructions/);
  assert.match(parsed, /Camera/);
  assert.match(parsed, /2/);
});

test("worksheet row limits still reject oversized references", async () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(
    Array.from({ length: 1001 }, (_, index) => [index]),
  ), "TooManyRows");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  await assert.rejects(
    parseReferenceFiles([upload("oversized.xlsx", buffer)]),
    /more than 1,000 rows/,
  );
});

test("empty, unsupported, malformed and oversized references fail explicitly", async () => {
  await assert.rejects(parseReferenceFiles([upload("empty.txt", Buffer.alloc(0))]), /no extractable text/);
  await assert.rejects(parseReferenceFiles([upload("file.exe", Buffer.from("invalid"))]), /Unsupported file/);
  await assert.rejects(parseReferenceFiles([upload("invalid.docx", Buffer.from("not a zip"))]), /Could not read/);
  await assert.rejects(parseReferenceFiles([upload("large.txt", Buffer.from("x".repeat(80001)))]), /too much text/);
});
