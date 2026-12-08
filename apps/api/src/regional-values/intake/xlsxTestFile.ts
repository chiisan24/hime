import { deflateRawSync } from "node:zlib";

/**
 * A small xlsx package for the tests of the reader and of the preprocessing: a ZIP made here, with the parts that are
 * given (deflated, or stored when `stored` is set). The CRC is not written: the reader does not use it. Only for tests.
 */
export function zipOf(parts: readonly Readonly<{ name: string; text: string; stored?: boolean }>[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = Buffer.from(part.name, "utf8");
    const raw = Buffer.from(part.text, "utf8");
    const data = part.stored === true ? raw : deflateRawSync(raw);
    const method = part.stored === true ? 0 : 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

/** The `xl/styles.xml` of a test: the number formats that are written (`numFmtId` 164 and up) and the formats of the cell styles, in order. */
export function stylesOf(customFormats: readonly Readonly<{ id: number; code: string }>[], cellStyleFormatIds: readonly number[]): string {
  const formats = customFormats.map((format) => `<numFmt numFmtId="${String(format.id)}" formatCode="${format.code.replaceAll('"', "&quot;")}"/>`).join("");
  const xfs = cellStyleFormatIds.map((id) => `<xf numFmtId="${String(id)}" fontId="0" fillId="0" borderId="0" xfId="0"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="${String(customFormats.length)}">${formats}</numFmts><cellXfs count="${String(cellStyleFormatIds.length)}">${xfs}</cellXfs></styleSheet>`;
}

/** An xlsx with the sheets that are given (name and the XML of `<sheetData>` and after), the shared strings, and the styles (none when `null`). */
export function xlsxOf(sheets: readonly Readonly<{ name: string; body: string }>[], sharedStrings: readonly string[] = [], styles: string | null = null): Uint8Array {
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
    .map((sheet, index) => `<sheet name="${sheet.name}" sheetId="${String(index + 1)}" r:id="rId${String(index + 1)}"/>`)
    .join("")}</sheets></workbook>`;
  const relations = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
    .map(
      (_sheet, index) =>
        `<Relationship Id="rId${String(index + 1)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${String(index + 1)}.xml"/>`,
    )
    .join("")}</Relationships>`;
  const strings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${String(sharedStrings.length)}" uniqueCount="${String(sharedStrings.length)}">${sharedStrings.join("")}</sst>`;
  return zipOf([
    { name: "[Content_Types].xml", text: "<Types/>" },
    { name: "xl/workbook.xml", text: workbook },
    { name: "xl/_rels/workbook.xml.rels", text: relations },
    { name: "xl/sharedStrings.xml", text: strings },
    ...(styles === null ? [] : [{ name: "xl/styles.xml", text: styles }]),
    ...sheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${String(index + 1)}.xml`,
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheet.body}</worksheet>`,
    })),
  ]);
}

/** A shared string item with the text as it is (no XML escaping is done here). */
export function si(text: string): string {
  return `<si><t xml:space="preserve">${text}</t></si>`;
}
