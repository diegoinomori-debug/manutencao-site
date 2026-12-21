import * as XLSX from "xlsx";
import * as CFB from "cfb";
import { calculateReport } from "./reportCalculations.js";
import { normalizeDateOnly, normalizeDateTime } from "./reportDates.js";

// Japanese full-width characters take roughly two Excel column units.
function reportLines(value, maxWidth = 54) {
  return String(value ?? "").replace(/\r\n?/g, "\n").split("\n").flatMap(text => {
    const lines = [];
    let line = "";
    let width = 0;
    for (const char of text) {
      const code = char.charCodeAt(0);
      const charWidth = code <= 127 || (code >= 0xff61 && code <= 0xff9f) ? 1 : 2;
      if (width + charWidth > maxWidth) {
        lines.push(line);
        line = "";
        width = 0;
      }
      line += char;
      width += charWidth;
    }
    lines.push(line);
    return lines;
  });
}

function buildCompanyReportSheet(report, calc) {
  const sheet = XLSX.utils.aoa_to_sheet([]);
  const merges = [];
  function cell(address, end, value) {
    XLSX.utils.sheet_add_aoa(sheet, [[value ?? ""]], { origin: address });
    if (end) merges.push(XLSX.utils.decode_range(address + ":" + end));
  }
  function section(row, lastRow, title, value) {
    if (title) cell("A" + row, "S" + row, title);
    const lines = reportLines(value, 76);
    const firstRow = title ? row + 1 : row;
    for (let index = firstRow; index <= lastRow; index++) {
      const line = index - firstRow;
      cell("B" + index, "S" + index, index === lastRow && lines.length > lastRow - firstRow + 1
        ? "続きは「修理報告」シートを参照" : lines[line]);
    }
  }

  cell("A1", "P1", report.reportType || "保全修理報告書");
  cell("Q1", null, "承認");
  cell("R1", null, "点検");
  cell("S1", null, "作成");
  cell("A2", null, "作業者");
  cell("B2", "P2", report.worker);
  cell("Q2", null, report.approvedBy);
  cell("R2", null, report.inspectedBy);
  cell("S2", null, report.createdBy || report.worker);
  cell("A3", "B3", "保全区分");
  cell("C3", "J3", report.maintenanceType);
  cell("K3", "M3", "承認状態");
  cell("N3", "S3", report.approvalStatus);
  for (const [row, label, value] of [
    [4, "不具合発生", normalizeDateTime(report.troubleDateTime)],
    [5, "作業開始", normalizeDateTime(report.workStartDateTime)],
    [6, "作業終了", normalizeDateTime(report.workEndDateTime)],
    [7, "生産再開", normalizeDateTime(report.productionStartDateTime)],
    [8, "停止除外時間（h）", report.stopExclusionHours],
    [9, "機能低下率（%）", report.functionDownRate],
    [10, "作成日", normalizeDateOnly(report.createdAt)],
  ]) {
    cell("A" + row, "D" + row, label);
    cell("E" + row, "S" + row, typeof value === "string" ? value.replace("T", " ") : value);
  }
  cell("A12", "C12", "グループ");
  cell("D12", "G12", report.groupName);
  cell("H12", "J12", "ライン");
  cell("K12", "M12", report.lineName);
  cell("N12", "O12", "設備");
  cell("P12", "S12", report.equipment);
  section(13, 16, "不具合現象", report.phenomenon);
  section(17, 20, "不具合箇所", report.troublePoint);
  section(21, 23, "なぜ1", report.why1);
  cell("A24", null, "なぜ2");
  section(24, 25, "", report.why2);
  cell("A26", null, "なぜ3");
  section(26, 27, "", report.why3);
  section(28, 41, "処置内容", report.action);
  cell("A43", "D43", "再発防止");
  cell("E43", "S43", report.recurrenceCategory);
  section(44, 46, "", report.recurrencePrevention);
  section(47, 49, "流出防止", report.outflowPrevention);
  cell("A51", "B51", "変更ランク");
  cell("C51", "F51", report.changeRank);
  cell("G51", null, "FP確認");
  cell("H51", "S51", report.fpInspection);
  cell("A59", "D59", "停止時間（h）");
  cell("E59", "H59", calc.stopTimeHours);
  cell("A60", "D60", "保全工数（h）");
  cell("E60", "H60", calc.laborHours);
  cell("A61", "D61", "労務費（円）");
  cell("E61", "H61", calc.laborCost);
  cell("M61", "Q61", "部品費（円）");
  cell("R61", "S61", calc.partsCost);
  cell("M62", "Q62", "合計費用（円）");
  cell("R62", "S62", calc.totalCost);
  sheet["!cols"] = Array.from({ length: 19 }, (_, index) => ({ wch: index >= 16 ? 12 : 5 }));
  sheet["!rows"] = Array.from({ length: 62 }, (_, index) => ({ hpt: index === 0 ? 26 : 17 }));
  sheet["!merges"] = merges;
  return sheet;
}

export function buildReportWorkbook(report) {
  const rows = [];
  const merges = [];
  function heading(title) {
    if (rows.length) rows.push([]);
    const index = rows.length;
    rows.push([title]);
    merges.push({ s: { r: index, c: 0 }, e: { r: index, c: 2 } });
  }
  function field(label, value) {
    const lines = typeof value === "number" ? [value] : reportLines(value);
    lines.forEach((line, index) => {
      const row = rows.length;
      rows.push([index === 0 ? label : "", line === "" && index === 0 && lines.length === 1 ? "―" : line]);
      merges.push({ s: { r: row, c: 1 }, e: { r: row, c: 2 } });
    });
  }

  const calc = calculateReport(report);
  heading("MIYAMA 保全修理報告書");
  field("設備名", report.equipment);
  field("ライン名", report.lineName);
  field("作成日", normalizeDateOnly(report.createdAt) || report.createdAt);
  field("承認状態", report.approvalStatus);
  field("停止時間（時間）", calc.stopTimeHours);

  heading("不具合と処置");
  field("不具合現象", report.phenomenon);
  field("不具合箇所", report.troublePoint);
  field("処置内容", report.action);

  heading("原因と再発防止");
  field("なぜ1", report.why1);
  field("なぜ2", report.why2);
  field("なぜ3", report.why3);
  field("再発防止", report.recurrencePrevention);
  field("流出防止", report.outflowPrevention);

  heading("作業・確認");
  field("作業者", report.worker);
  field("作業開始", normalizeDateTime(report.workStartDateTime)?.replace("T", " "));
  field("作業終了", normalizeDateTime(report.workEndDateTime)?.replace("T", " "));
  field("点検者", report.inspectedBy);
  field("承認者", report.approvedBy);

  heading("費用");
  field("労務費（円）", calc.laborCost);
  field("部品費（円）", calc.partsCost);
  field("合計費用（円）", calc.totalCost);

  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = [{ wch: 21 }, { wch: 36 }, { wch: 36 }];
  sheet["!merges"] = merges;
  const bodyRowHeight = rows.length <= 34 ? 26 : 22;
  sheet["!rows"] = rows.map((row, index) => ({ hpt: index === 0 ? 38 : row.length === 1 ? 30 : row.length ? bodyRowHeight : 9 }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "修理報告");
  XLSX.utils.book_append_sheet(workbook, buildCompanyReportSheet(report, calc), "報告書");
  return workbook;
}

export function writeReportWorkbook(report) {
  const workbook = buildReportWorkbook(report);
  const data = XLSX.write(workbook, { bookType: "xlsx", type: "array", cellStyles: true });
  const archive = CFB.read(new Uint8Array(data), { type: "array" });
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  function updateXml(path, transform) {
    const entry = CFB.find(archive, path);
    entry.content = encoder.encode(transform(decoder.decode(entry.content)));
    entry.size = entry.content.length;
  }

  // SheetJS CE writes the cells but omits custom styles and page setup.
  const palette = [
    { size: 20, ink: "FFFFFF", fill: "17365D", bold: true },
    { size: 15, ink: "FFFFFF", fill: "21647D", bold: true },
    { size: 12, ink: "17365D", fill: "E6EFF6", bold: true },
    { size: 13, ink: "1E293B", fill: "F5F8FB", bold: false },
  ];
  const styleIds = [];
  updateXml("/xl/styles.xml", xml => {
    function appendStyles(tag, entries) {
      let firstIndex;
      xml = xml.replace(new RegExp('<' + tag + ' count="(\\d+)">([\\s\\S]*?)</' + tag + '>'),
        (_match, count, content) => {
          firstIndex = Number(count);
          return '<' + tag + ' count="' + (firstIndex + entries.length) + '">' +
            content + entries.join("") + '</' + tag + '>';
        });
      return firstIndex;
    }
    const fontStart = appendStyles("fonts", palette.map(({ size, ink, bold }) =>
      '<font>' + (bold ? "<b/>" : "") + '<sz val="' + size + '"/><color rgb="FF' + ink +
      '"/><name val="Yu Gothic"/></font>'));
    const fillStart = appendStyles("fills", palette.map(({ fill }) =>
      '<fill><patternFill patternType="solid"><fgColor rgb="FF' + fill +
      '"/><bgColor indexed="64"/></patternFill></fill>'));
    const styleStart = appendStyles("cellXfs", palette.map((_style, index) =>
      '<xf numFmtId="0" fontId="' + (fontStart + index) + '" fillId="' + (fillStart + index) +
      '" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">' +
      '<alignment horizontal="left" vertical="center" indent="1"/></xf>'));
    palette.forEach((_style, index) => styleIds.push(styleStart + index));
    return xml;
  });
  const headingRows = new Set(workbook.Sheets["修理報告"]["!merges"]
    .filter(merge => merge.s.c === 0).map(merge => merge.s.r + 1));
  updateXml("/xl/worksheets/sheet1.xml", xml => xml
    .replace(/<worksheet\b[^>]*>/, '$&<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>')
    .replace("<sheetView ", '<sheetView showGridLines="0" ')
    .replace(/<c r="([AB])(\d+)"([^>]*?)>/g, (_match, column, row, attrs) => {
      const style = row === "1" ? 0 : headingRows.has(Number(row)) ? 1 : column === "A" ? 2 : 3;
      return '<c r="' + column + row + '" s="' + styleIds[style] + '"' + attrs + ">";
    })
    .replace("<ignoredErrors>",
      '<printOptions horizontalCentered="1"/>' +
      '<pageMargins left="0.4" right="0.4" top="0.45" bottom="0.45" header="0.15" footer="0.15"/>' +
      '<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"/><ignoredErrors>'));
  return new Uint8Array(CFB.write(archive, { type: "array", fileType: "zip", compression: true }));
}
