import path from "node:path";
import { PDFParse } from "pdf-parse";
import * as XLSX from "xlsx";
import mammoth from "mammoth";
import { ALLOWED_EXTENSIONS } from "./constants";

const MAX_REFERENCE_CHARACTERS = 80000;

export async function parseReferenceFiles(files: Express.Multer.File[]): Promise<string> {
  const references: string[] = [];
  let totalLength = 0;
  for (const file of files) {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.includes(extension)) {
      throw new Error(`Unsupported file: ${file.originalname}. Use PDF, Excel, CSV, TXT, or DOCX.`);
    }
    let text: string;
    try {
      if (extension === ".pdf") {
        const parser = new PDFParse({ data: new Uint8Array(file.buffer) });
        try {
          text = (await parser.getText()).text;
        } finally {
          await parser.destroy();
        }
      } else if (extension === ".xlsx" || extension === ".xls" || extension === ".csv") {
        const workbook = XLSX.read(file.buffer, { type: "buffer", sheetRows: 1001, cellFormula: false, cellHTML: false });
        text = workbook.SheetNames.map((name) => {
          const sheet = workbook.Sheets[name];
          if (!sheet) return "";
          const range = sheet["!fullref"] ?? sheet["!ref"];
          if (range && XLSX.utils.decode_range(range).e.r >= 1000) {
            throw new Error("A worksheet contains more than 1,000 rows. Upload a smaller reference sample.");
          }
          return `Worksheet: ${name}\n${XLSX.utils.sheet_to_csv(sheet)}`;
        }).join("\n\n");
      } else if (extension === ".docx") {
        text = (await mammoth.extractRawText({ buffer: file.buffer })).value;
      } else {
        text = file.buffer.toString("utf8");
      }
    } catch (error) {
      throw new Error(`Could not read ${file.originalname}: ${error instanceof Error ? error.message : "invalid file"}`);
    }
    if (!text.trim()) throw new Error(`${file.originalname} has no extractable text. Scanned PDFs need OCR before uploading.`);
    totalLength += text.length;
    if (totalLength > MAX_REFERENCE_CHARACTERS) {
      throw new Error("The reference files contain too much text. Upload a smaller sample (up to 80,000 characters).");
    }
    references.push(`REFERENCE FILE: ${file.originalname}\n${text}`);
  }
  return references.join("\n\n");
}
