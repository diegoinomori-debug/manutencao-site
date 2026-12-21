export const TASK_STATUSES = ["未着手", "対応中", "待ち", "完了確認待ち", "完了", "中止"];
export const TASK_PRIORITIES = ["緊急", "高", "通常"];
export const TASK_WAIT_REASONS = ["部品待ち", "見積待ち", "承認待ち", "業者待ち", "日程調整", "その他"];
export const TASK_QUEUES = {
  overdue: "期限超過", week: "今週の期限", follow: "確認予定", unassigned: "担当未設定", review: "完了確認待ち",
};

export function taskFacet({ view = "open", status = "", priority = "", machine = "", assignee = "" }) {
  return JSON.stringify([view, status, priority, machine, assignee]);
}

export function taskFacets(task) {
  const view = ["完了", "中止"].includes(task.status) ? "closed" : "open";
  const assignees = [...new Set(["", task.assignee, ...task.collaborators])];
  const facets = ["", task.status].flatMap(status =>
    ["", task.priority].flatMap(priority =>
      [...new Set(["", task.machine])].flatMap(machine =>
        assignees.map(assignee => taskFacet({ view, status, priority, machine, assignee })))));
  if (task.calendarEnabled && task.due && view === "open") facets.push(taskFacet({ view: "calendar" }));
  return facets;
}

export function taskDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : "";
}

export function taskWeek(now = new Date()) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", dateStyle: "short" }).format(now);
  const sunday = new Date(today + "T00:00:00Z");
  const offset = (sunday.getUTCDay() + 6) % 7;
  const monday = new Date(sunday);
  monday.setUTCDate(monday.getUTCDate() - offset);
  sunday.setUTCDate(sunday.getUTCDate() + 6 - offset);
  return { today, monday: monday.toISOString().slice(0, 10), sunday: sunday.toISOString().slice(0, 10) };
}

export const taskTitleKey = value => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
