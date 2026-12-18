import * as XLSX from "xlsx";
import { taskTitleKey } from "../../lib/task-model.js";

export function readTaskSheet(bytes, file) {
  const workbook = XLSX.read(bytes, { type: "array", cellDates: true, sheetRows: 1001 });
  const sheet = workbook.Sheets["メモ書き"];
  if (!sheet || sheet.B1?.v !== "項目" || sheet.F1?.v !== "予定" || sheet.H1?.v !== "実績") {
    throw new Error("「メモ書き」シートと「項目」「予定」「実績」の列を確認してください。");
  }
  const count = XLSX.utils.decode_range(sheet["!fullref"] || sheet["!ref"]).e.r;
  if (count > 1000) throw new Error("一度に確認できるのは1,000行までです。");
  const display = cell => cell ? String(cell.w ?? cell.v ?? "") : "";
  const rows = [];
  for (let index = 1; index <= count; index++) {
    const row = index + 1;
    const cells = Array.from({ length: 13 }, (_, col) => display(sheet[XLSX.utils.encode_cell({ r: index, c: col })]));
    if (!cells.some(value => value.trim())) continue;
    const dateCell = sheet["F" + row];
    const parsed = dateCell?.t === "d" ? dateCell.v : null;
    const due = parsed && parsed.getFullYear() >= 1900
      ? [parsed.getFullYear(), String(parsed.getMonth() + 1).padStart(2, "0"), String(parsed.getDate()).padStart(2, "0")].join("-") : "";
    rows.push({
      file, sheet: "メモ書き", row, cells, name: cells[1].trim(), assignee: cells[2], due,
      notes: [3, 4, 8, 9, 10, 11, 12].map(i => cells[i]).filter(Boolean).join("\n"),
      issues: [
        !cells[1].trim() && "業務名なし",
        (cells[5] && !due || cells[6]) && "予定日を要確認",
        cells[7] && "実績あり・状況を要確認",
        /中止|中断|保留/.test(cells.join(" ")) && "中止・中断等の記載あり",
      ].filter(Boolean),
    });
  }
  const frequencies = new Map();
  for (const row of rows) {
    const key = taskTitleKey(row.name);
    frequencies.set(key, (frequencies.get(key) || 0) + 1);
  }
  return rows.map(row => ({ ...row, repeated: Boolean(row.name && frequencies.get(taskTitleKey(row.name)) > 1) }));
}
