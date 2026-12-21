import { FieldPath } from "firebase-admin/firestore";
import { authorize, bodyObject, endpoint, hash, HttpError, text } from "../lib/miyama-server.js";
import { TASK_STATUSES, TASK_PRIORITIES, TASK_WAIT_REASONS, TASK_QUEUES, taskFacet, taskFacets, taskDate, taskWeek, taskTitleKey } from "../lib/task-model.js";

const PAGE_SIZE = 25;
const LINKS = { report: "maintenanceReports", work: "plannedWorks", equipment: "newEquipmentProjects" };
const dueMissing = "9999-12-31";
const listFields = ["name", "machine", "assignee", "assigneeName", "priority", "due", "status", "nextAction", "followDate"];
const writableActions = ["create", "manage", "progress", "submit", "return", "confirm"];
const invalid = message => { throw new HttpError(400, message); };
const forbidden = () => { throw new HttpError(403, "この操作を行う権限がありません。"); };

function docId(value) {
  const id = text(value, 128);
  if (!id || id.includes("/") || [".", ".."].includes(id)) invalid("IDを確認してください。");
  return id;
}

function day(value) {
  const input = text(value, 10);
  if (input && !taskDate(input)) invalid("日付を確認してください。");
  return input;
}

function select(value, options, message) {
  if (!options.includes(value)) invalid(message);
  return value;
}

function filteredQuery(collection, filter, queue, week) {
  const query = collection.where("facets", "array-contains", taskFacet(filter));
  switch (queue) {
    case "overdue": return { query: query.where("dueKey", "<", week.today), order: "dueKey" };
    case "week": return { query: query.where("dueKey", ">=", week.monday).where("dueKey", "<=", week.sunday), order: "dueKey" };
    case "follow": return { query: query.where("followKey", "<=", week.today), order: "followKey" };
    case "unassigned": return { query: query.where("unassigned", "==", true), order: "sortKey" };
    case "review": return { query: query.where("needsReview", "==", true), order: "sortKey" };
    default: return { query, order: "sortKey" };
  }
}

async function list(collection, input) {
  const queue = select(input.queue ?? "", ["", ...Object.keys(TASK_QUEUES)], "表示条件を確認してください。");
  const filter = {
    view: select(input.view ?? "open", ["open", "closed"], "表示条件を確認してください。"),
    status: select(input.status ?? "", ["", ...TASK_STATUSES], "状況を確認してください。"),
    priority: select(input.priority ?? "", ["", ...TASK_PRIORITIES], "優先度を確認してください。"),
    assignee: text(input.assignee, 128),
    machine: text(input.machine, 240),
  };
  const week = taskWeek();
  const { query, order } = filteredQuery(collection, filter, queue, week);
  let page = query.orderBy(order).orderBy(FieldPath.documentId());
  if (input.cursor) page = page.startAfter(text(input.cursor.value, 40), docId(input.cursor.id));
  const counts = input.counts === true ? Promise.all(Object.keys(TASK_QUEUES).map(async key => {
    const result = await filteredQuery(collection, { view: "open" }, key, week).query.count().get();
    return [key, result.data().count];
  })) : Promise.resolve(null);
  const [snapshot, totals] = await Promise.all([page.limit(PAGE_SIZE).select(order, ...listFields).get(), counts]);
  const last = snapshot.docs.at(-1);
  return {
    rows: snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })),
    cursor: snapshot.size === PAGE_SIZE ? { value: last.get(order), id: last.id } : null,
    counts: totals && Object.fromEntries(totals),
  };
}

async function calendarTasks(collection, input) {
  const start = day(input.start);
  const end = day(input.end);
  if (!start || !end || end < start || Date.parse(end) - Date.parse(start) > 31 * 86400000) {
    invalid("カレンダーの期間を確認してください。");
  }
  let query = collection.where("facets", "array-contains", taskFacet({ view: "calendar" }))
    .where("dueKey", ">=", start).where("dueKey", "<=", end)
    .orderBy("dueKey").orderBy(FieldPath.documentId());
  if (input.cursor) query = query.startAfter(day(input.cursor.value), docId(input.cursor.id));
  const snapshot = await query.limit(PAGE_SIZE).select("name", "machine", "due", "assigneeName", "priority").get();
  const last = snapshot.docs.at(-1);
  return {
    rows: snapshot.docs.map(row => ({ id: row.id, ...row.data() })),
    cursor: snapshot.size === PAGE_SIZE ? { value: last.get("due"), id: last.id } : null,
  };
}

function updateProgress(task, input) {
  const status = select(input.status, TASK_STATUSES.slice(0, 3), "状況を確認してください。");
  const nextAction = text(input.nextAction, 600);
  const followDate = day(input.followDate);
  const waitReason = status === "待ち" ? select(input.waitReason, TASK_WAIT_REASONS, "待ちの理由を選んでください。") : "";
  if (status === "待ち" && (!nextAction || !followDate)) invalid("待ちの場合は次の対応と次回確認日を入力してください。");
  return { ...task, status, nextAction, followDate, waitReason, note: text(input.note, 12000) };
}

async function assignments(tx, db, input) {
  const assignee = text(input.assignee, 128);
  if (!Array.isArray(input.collaborators) || input.collaborators.length > 12) invalid("協力者は12名まで指定できます。");
  const collaborators = [...new Set(input.collaborators.map(docId))].filter(uid => uid !== assignee);
  const ids = [...(assignee ? [docId(assignee)] : []), ...collaborators];
  const names = {};
  if (ids.length) {
    const docs = await tx.getAll(...ids.map(uid => db.collection("users").doc(uid)));
    for (const doc of docs) {
      if (!doc.exists || doc.get("active") !== true) invalid("有効な担当者・協力者を選んでください。");
      names[doc.id] = doc.get("name") || doc.id;
    }
  }
  return { assignee, collaborators, assigneeName: assignee ? names[assignee] : "" };
}

async function taskLink(tx, db, input) {
  if (!input?.kind) return null;
  const type = select(input.kind, Object.keys(LINKS), "関連記録の種類を選んでください。");
  const id = docId(input.id);
  const target = await tx.get(db.collection(LINKS[type]).doc(id));
  if (!target.exists) invalid("関連記録が見つかりません。");
  return { kind: type, id };
}

function sourceData(input) {
  if (!input) return null;
  const row = Number(input.row);
  if (!Number.isInteger(row) || row < 2 || row > 1000000 || !Array.isArray(input.cells) || input.cells.length !== 13) {
    invalid("取込元の行を確認してください。");
  }
  return {
    file: text(input.file, 255), sheet: text(input.sheet, 31), row,
    cells: input.cells.map(value => {
      if (typeof value !== "string" || value.length > 20000) invalid("取込元のセルの内容が長すぎます。");
      return value;
    }),
  };
}

async function mutate(collection, access, action, input, manager) {
  const { adminDb: db, decoded, profile } = access;
  const source = action === "create" ? sourceData(input.source) : null;
  const ref = action === "create"
    ? (source ? collection.doc("import-" + hash(JSON.stringify([source.sheet, source.row, source.cells]))) : collection.doc())
    : collection.doc(docId(input.id));
  const actor = { uid: decoded.uid, name: profile.name || decoded.uid };
  await db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const old = snapshot.data();
    const now = new Date().toISOString();
    const { today } = taskWeek(new Date(now));
    if (action === "create" && old) throw new HttpError(409, "同じ取込行が登録済みです。");
    if (action !== "create" && !old) throw new HttpError(404, "業務が見つかりません。");
    if (old && input.version !== old.version) throw new HttpError(409, "更新されています。画面を開き直してください。");
    if (!manager && !(["progress", "submit"].includes(action) && [old?.assignee, ...(old?.collaborators || [])].includes(actor.uid))) forbidden();

    let task;
    let reason = "";
    if (["create", "manage"].includes(action)) {
      if (old && ["完了", "中止", "完了確認待ち"].includes(old.status)) forbidden();
      const name = text(input.name, 240);
      if (!name) invalid("業務名を入力してください。");
      const due = day(input.due);
      if (old && due !== old.due) {
        reason = text(input.reason, 600);
        if (!reason) invalid("期限の変更理由を入力してください。");
      }
      const people = await assignments(tx, db, input);
      const link = await taskLink(tx, db, input.link);
      task = {
        ...old, ...people, name, titleKey: taskTitleKey(name), due, link,
        calendarEnabled: (input.calendarEnabled ?? old?.calendarEnabled) === true,
        machine: text(input.machine, 240),
        priority: select(input.priority, TASK_PRIORITIES, "優先度を選んでください。"),
        ...(old ? {} : { createdAt: now, createdBy: actor, source, completedDate: "", confirmedDate: "" }),
      };
      if (input.status === "中止") {
        if (!old) invalid("新規業務の状況を確認してください。");
        task = { ...task, status: "中止" };
      } else task = updateProgress(task, input);
    } else if (["progress", "submit"].includes(action)) {
      if (!TASK_STATUSES.slice(0, 3).includes(old.status)) forbidden();
      task = updateProgress(old, action === "submit" ? { ...input, status: "対応中" } : input);
      if (action === "submit") task = { ...task, status: "完了確認待ち", completedDate: today };
    } else {
      if (old.status !== "完了確認待ち") forbidden();
      if (action === "return") {
        reason = text(input.reason, 600);
        if (!reason) invalid("差戻しの理由を入力してください。");
        task = { ...old, status: "対応中", completedDate: "", nextAction: reason };
      } else task = { ...old, status: "完了", confirmedDate: today, confirmedBy: actor };
    }
    task = {
      ...task, version: (old?.version ?? 0) + 1, updatedAt: now, updatedBy: actor,
      facets: taskFacets(task), dueKey: task.due || dueMissing, followKey: task.followDate || dueMissing,
      sortKey: TASK_PRIORITIES.indexOf(task.priority) + "|" + (task.due || dueMissing),
      unassigned: !task.assignee, needsReview: task.status === "完了確認待ち",
    };
    tx.set(ref, task);
    tx.create(ref.collection("history").doc(), {
      action, actor, at: now, version: task.version, reason,
      before: old ? { status: old.status, assignee: old.assignee, assigneeName: old.assigneeName, due: old.due } : null,
      after: { status: task.status, assignee: task.assignee, assigneeName: task.assigneeName, due: task.due },
    });
  });
  return { id: ref.id };
}

export default endpoint(["POST"], async (req, res) => {
  const input = bodyObject(req, 350000);
  const write = writableActions.includes(input.action);
  const access = await authorize(req, { write });
  const { adminDb, profile, decoded } = access;
  const collection = adminDb.collection("serviceTasks");
  const manager = profile.readOnly !== true && (profile.canManageTasks === true || profile.role === "admin" || profile.isAdmin === true);
  if (input.action === "list") return res.status(200).json(await list(collection, input));
  if (input.action === "calendar") return res.status(200).json(await calendarTasks(collection, input));
  if (input.action === "people") {
    const snapshot = await adminDb.collection("users").where("active", "==", true).select("name").get();
    return res.status(200).json({ people: snapshot.docs.map(doc => ({ uid: doc.id, name: doc.get("name") || doc.id })), manager });
  }
  if (input.action === "links") {
    if (!manager) forbidden();
    const kind = select(input.kind, Object.keys(LINKS), "関連記録の種類を選んでください。");
    const results = await adminDb.collection(LINKS[kind]).orderBy("createdAt", "desc").limit(25)
      .select("title", "projectName", "equipment", "phenomenon").get();
    return res.status(200).json({ records: results.docs.map(doc => {
      const record = doc.data();
      return { id: doc.id, label: record.title || record.projectName ||
        [record.equipment, record.phenomenon].filter(Boolean).join(" ／ ") || doc.id };
    }) });
  }
  if (input.action === "detail") {
    const ref = collection.doc(docId(input.id));
    const [doc, history] = await Promise.all([ref.get(), ref.collection("history").orderBy("version", "desc").limit(25).get()]);
    if (!doc.exists) throw new HttpError(404, "業務が見つかりません。");
    const task = doc.data();
    for (const key of ["facets", "dueKey", "followKey", "sortKey", "titleKey", "needsReview", "unassigned"]) {
      delete task[key];
    }
    return res.status(200).json({ task: { ...task, id: doc.id }, history: history.docs.map(row => ({ id: row.id, ...row.data() })),
      canProgress: profile.readOnly !== true && (manager || [task.assignee, ...task.collaborators].includes(decoded.uid)) });
  }
  if (input.action === "duplicates") {
    if (!manager) forbidden();
    if (!Array.isArray(input.names) || input.names.length > 25) invalid("確認できるのは25件までです。");
    const keys = [...new Set(input.names.map(name => taskTitleKey(text(name, 240))).filter(Boolean))];
    const snapshot = keys.length
      ? await collection.where("titleKey", "in", keys).select("titleKey").limit(100).get() : null;
    return res.status(200).json({ matches: [...new Set(snapshot?.docs.map(doc => doc.get("titleKey")) || [])], incomplete: snapshot?.size === 100 });
  }
  if (write) return res.status(200).json(await mutate(collection, access, input.action, input, manager));
  invalid("操作を確認してください。");
});
