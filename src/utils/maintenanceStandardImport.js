export const maintenanceStandardSheet = "定期保全一括取込";

export const maintenanceStandardHeaders = [
  "設備名", "工程", "部位", "保全種別", "作業内容", "方法", "不具合時の対応",
  "実施周期（日）", "生産数周期（回）", "原本の周期", "確認事項", "出典",
];

export function parseMaintenanceStandard(rows) {
  if (!maintenanceStandardHeaders.every((heading, i) => rows[0]?.[i] === heading)) {
    throw new Error("定期保全一括取込シートの列見出しを確認してください。");
  }
  return rows.slice(1).flatMap((row, index) => {
    if (!row?.some(value => String(value ?? "").trim())) return [];
    const [equipment, process, partName, type, detail, method, action, days, count, original, review, source] =
      maintenanceStandardHeaders.map((_, i) => String(row[i] ?? "").trim());
    const interval = days || count;
    const validInterval = !(days && count) && /^[1-9]\d*$/.test(interval) && Number.isSafeInteger(Number(interval));
    const error = review || (!equipment || !process || !partName || !detail || !["点検", "交換", "給油", "清掃", "その他"].includes(type)
      ? "設備名・工程・部位・保全種別・作業内容を確認してください。"
      : validInterval ? "" : "日数または生産数の周期を入力してください。");
    return [{
      rowNumber: index + 2,
      error,
      item: {
        equipment,
        lineName: equipment,
        equipment2Name: process,
        sectionName: partName,
        partName,
        maintenanceType: type,
        maintenanceDetail: detail,
        method,
        responseAction: action,
        maintenanceMode: count ? "定量保全" : "定期保全",
        cycle: days ? Number(days) : "",
        cycleProductionCount: count ? Number(count) : "",
        lastDate: "",
        nextDate: "",
        owner: "",
        note: [source, original && `原本周期：${original}`, method && `方法：${method}`, action && `不具合時：${action}`].filter(Boolean).join("\n"),
        category: "定期保全",
        isMaintenanceTarget: true,
        stockQty: 0,
      },
    }];
  });
}
