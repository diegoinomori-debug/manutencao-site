import { useCallback, useEffect, useRef, useState } from "react";
import { TASK_PRIORITIES, TASK_STATUSES, TASK_WAIT_REASONS, TASK_QUEUES, taskTitleKey } from "../../lib/task-model";
import { readTaskSheet } from "../utils/taskImport";
import "./ServiceTasks.css";

const initialFilter = { view: "open", queue: "", assignee: "", machine: "", status: "", priority: "" };
const blank = { name: "", machine: "", assignee: "", collaborators: [], priority: "通常", due: "", status: "未着手", nextAction: "", followDate: "", waitReason: "", note: "", reason: "", link: null };
const linkTypes = { report: "修理報告", work: "工事", equipment: "新規設備" };
const actionNames = { create: "登録", manage: "管理項目更新", progress: "進捗更新", submit: "作業完了", return: "差戻し", confirm: "確認して完了" };
const openStatuses = TASK_STATUSES.slice(0, 3);
const showDate = date => date || "—";
const dateTime = value => new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "short", timeStyle: "short" }).format(new Date(value));

function Options({ values }) {
  return values.map(value => <option key={value}>{value}</option>);
}

export default function ServiceTasks({ user, machines, openLink, selectedTaskId, onOpenCalendar }) {
  const [filter, setFilter] = useState(initialFilter);
  const [query, setQuery] = useState({ ...initialFilter, cursor: null, counts: true });
  const [cursorStack, setCursorStack] = useState([]);
  const [page, setPage] = useState({ rows: [] });
  const [counts, setCounts] = useState({});
  const [people, setPeople] = useState([]);
  const [manager, setManager] = useState(false);
  const [detail, setDetail] = useState(null);
  const [draft, setDraft] = useState(null);
  const [preview, setPreview] = useState([]);
  const [previewPage, setPreviewPage] = useState(0);
  const [duplicateCheck, setDuplicateCheck] = useState(null);
  const previewLoad = useRef(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [links, setLinks] = useState(null);
  const editorRef = useRef(null);
  const editorKey = draft?.id || (draft ? "new-" + (draft.source?.row ?? "") : "");

  useEffect(() => {
    if (editorKey) {
      editorRef.current?.focus({ preventScroll: true });
      editorRef.current?.scrollIntoView({ block: "start" });
    }
  }, [editorKey]);

  const request = useCallback(async (input, signal) => {
    const token = await user.getIdToken();
    const result = await fetch("/api/tasks", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(input), signal,
    });
    const data = await result.json();
    if (!result.ok) throw new Error(data.error || "通信に失敗しました。");
    return data;
  }, [user]);

  useEffect(() => {
    if (!selectedTaskId) return;
    const abort = new AbortController();
    request({ action: "detail", id: selectedTaskId }, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      setDetail(result);
      setDraft({ ...result.task, reason: "" });
    }).catch(error => { if (!abort.signal.aborted) setMessage(error.message); });
    return () => abort.abort();
  }, [request, selectedTaskId]);

  const linkKind = draft?.link?.kind;
  useEffect(() => {
    if (!linkKind || !manager) return;
    const abort = new AbortController();
    request({ action: "links", kind: linkKind }, abort.signal)
      .then(result => {
        if (!abort.signal.aborted) setLinks({ kind: linkKind, records: result.records });
      })
      .catch(error => { if (!abort.signal.aborted) setMessage(error.message); });
    return () => abort.abort();
  }, [linkKind, manager, request]);
  const linkRecords = links?.kind === linkKind ? links?.records || [] : [];

  useEffect(() => {
    const abort = new AbortController();
    request({ action: "people" }, abort.signal).then(result => {
      setPeople(result.people.sort((a, b) => a.name.localeCompare(b.name, "ja")));
      setManager(result.manager);
    }).catch(error => { if (!abort.signal.aborted) setMessage(error.message); });
    return () => abort.abort();
  }, [request]);

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    request({ action: "list", ...query }, abort.signal).then(result => {
      setPage(result);
      if (result.counts) setCounts(result.counts);
    }).catch(error => {
      if (!abort.signal.aborted) {
        setPage({ rows: [] });
        setMessage(error.message);
      }
    }).finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [query, request]);

  function apply(next, refreshCounts = false) {
    setFilter(next);
    setCursorStack([]);
    setQuery({ ...next, cursor: null, counts: refreshCounts });
  }

  async function open(id) {
    setBusy(true);
    setMessage("");
    try {
      const result = await request({ action: "detail", id });
      setDetail(result);
      setDraft({ ...result.task, reason: "" });
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function save(action) {
    if (!draft || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const { id } = await request({ ...draft, action });
      const result = await request({ action: "detail", id });
      setDetail(result);
      setDraft({ ...result.task, reason: "" });
      setMessage("保存しました。");
      apply(filter, true);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  function setField(key, value) {
    setDraft(previous => ({ ...previous, [key]: value }));
  }

  async function loadPreview(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setMessage("5 MB 以下の Excel ファイルを選んでください。");
      return;
    }
    const loadId = ++previewLoad.current;
    try {
      const bytes = await file.arrayBuffer();
      if (loadId !== previewLoad.current) return;
      setPreview(readTaskSheet(bytes, file.name));
      setPreviewPage(0);
      setDuplicateCheck(null);
      setMessage("プレビューのみです。登録する行は内容を確認して個別に保存してください。");
    } catch (error) {
      if (loadId === previewLoad.current) setMessage(error.message);
    }
  }

  function removePreviewRows(rowNumber) {
    previewLoad.current++;
    const remaining = rowNumber === undefined ? [] : preview.filter(row => row.row !== rowNumber);
    setPreview(remaining);
    setPreviewPage(Math.max(0, Math.min(previewPage, Math.ceil(remaining.length / 25) - 1)));
    setDuplicateCheck(null);
    if (!draft?.id && draft?.source && (rowNumber === undefined || draft.source.row === rowNumber)) {
      setDraft(null);
      setDetail(null);
    }
    setMessage(rowNumber === undefined ? "取込プレビューをクリアしました。" : "この行を取込対象から外しました。");
  }

  const previewRows = preview.slice(previewPage * 25, previewPage * 25 + 25);
  useEffect(() => {
    if (!manager || !preview.length) return;
    const abort = new AbortController();
    const names = preview.slice(previewPage * 25, previewPage * 25 + 25).map(row => row.name.slice(0, 240));
    request({ action: "duplicates", names }, abort.signal)
      .then(result => {
        if (!abort.signal.aborted) setDuplicateCheck({ ...result, page: previewPage });
      })
      .catch(error => { if (!abort.signal.aborted) setMessage(error.message); });
    return () => abort.abort();
  }, [preview, previewPage, manager, request]);

  const editableStatus = draft && openStatuses.includes(detail?.task.status || draft.status);
  const canEditManagement = editableStatus && manager;
  const canEditProgress = editableStatus && (manager || detail?.canProgress);
  const input = (label, key, { type = "text", disabled = false, required = false, list } = {}) => (
    <label>{label}<input type={type} value={draft[key]} onChange={e => setField(key, e.target.value)} disabled={disabled || busy} required={required} list={list} /></label>
  );
  const filterField = (label, key, options) => <label>{label}<select value={filter[key]} onChange={e => setFilter({ ...filter, [key]: e.target.value })}><option value="">すべて</option>{options}</select></label>;

  return <section className="serviceTasks" lang="ja" data-no-translate="true">
    <header className="serviceTasksHeader">
      <h2>業務管理</h2>
      {manager && <button type="button" className="primaryButton" disabled={busy} onClick={() => { setDetail(null); setDraft({ ...blank }); }}>新規登録</button>}
    </header>
    <nav className="serviceTasksQueues" aria-label="業務の確認項目">
      {Object.entries(TASK_QUEUES).map(([key, label]) => <button type="button" key={key} aria-pressed={query.queue === key}
        onClick={() => apply({ ...initialFilter, queue: query.queue === key ? "" : key })}>
        {label}<strong>{counts[key] ?? "—"}</strong>
      </button>)}
    </nav>
    <div className="serviceTasksViews" aria-label="表示する業務">
      <button type="button" aria-pressed={query.view === "open"} onClick={() => apply({ ...initialFilter, view: "open" })}>未完了</button>
      <button type="button" aria-pressed={query.view === "closed"} onClick={() => apply({ ...initialFilter, view: "closed" })}>完了・中止</button>
    </div>
    <form className="serviceTasksFilters" onSubmit={e => { e.preventDefault(); apply(filter); }}>
      {filterField("担当者・協力者", "assignee", people.map(person => <option key={person.uid} value={person.uid}>{person.name}</option>))}
      <label>設備・ライン<input list="service-task-machines" value={filter.machine} onChange={e => setFilter({ ...filter, machine: e.target.value })} /></label>
      <datalist id="service-task-machines"><Options values={machines} /></datalist>
      {filterField("状況", "status", <Options values={query.view === "open" ? TASK_STATUSES.slice(0, 4) : TASK_STATUSES.slice(4)} />)}
      {filterField("優先度", "priority", <Options values={TASK_PRIORITIES} />)}
      <button type="submit" className="primaryButton">絞り込む</button>
    </form>
    {message && <p role="status" className="serviceTasksMessage">{message}</p>}
    {draft && <form ref={editorRef} tabIndex={-1} className="serviceTasksEditor" onSubmit={e => { e.preventDefault(); if (canEditProgress) save(draft.id ? (canEditManagement ? "manage" : "progress") : "create"); }}>
      <header className="serviceTasksHeader"><h3>{draft.id ? "業務の詳細" : "新規業務"}</h3>
        <button type="button" disabled={busy} onClick={() => { setDraft(null); setDetail(null); }}>閉じる</button></header>
      <div className="serviceTasksForm">
        {input("業務名", "name", { disabled: !canEditManagement, required: true })}
        {input("設備・ライン", "machine", { disabled: !canEditManagement, list: "service-task-machines" })}
        <label>担当者<select value={draft.assignee} disabled={!canEditManagement || busy} onChange={e => setField("assignee", e.target.value)}>
          <option value="">担当未設定</option>{people.map(person => <option key={person.uid} value={person.uid}>{person.name}</option>)}
        </select></label>
        <details className="serviceTasksCollaborators"><summary>協力者（{draft.collaborators.length}名）</summary>
          {people.filter(person => person.uid !== draft.assignee).map(person => <label key={person.uid}><input type="checkbox"
            disabled={!canEditManagement || busy} checked={draft.collaborators.includes(person.uid)}
            onChange={e => setField("collaborators", e.target.checked ? [...draft.collaborators, person.uid] : draft.collaborators.filter(id => id !== person.uid))} />{person.name}</label>)}
        </details>
        <label>優先度<select value={draft.priority} disabled={!canEditManagement || busy} onChange={e => setField("priority", e.target.value)}><Options values={TASK_PRIORITIES} /></select></label>
        {input("期限", "due", { type: "date", disabled: !canEditManagement })}
        {canEditManagement && <label style={{ display: "flex", alignItems: "center" }}>
          <input type="checkbox" style={{ width: "auto" }} checked={draft.calendarEnabled === true} disabled={busy}
            onChange={e => setField("calendarEnabled", e.target.checked)} /> 期限をカレンダーに表示
        </label>}
        <label>状況<select value={draft.status} disabled={!canEditProgress || busy} onChange={e => setField("status", e.target.value)}>
          <Options values={editableStatus ? [...openStatuses, ...(manager && draft.id ? ["中止"] : [])] : [draft.status]} />
        </select></label>
        {draft.status === "待ち" && <label>待ちの理由<select required value={draft.waitReason} disabled={!canEditProgress || busy} onChange={e => setField("waitReason", e.target.value)}><option value="">選択</option><Options values={TASK_WAIT_REASONS} /></select></label>}
        {input("次の対応", "nextAction", { disabled: !canEditProgress, required: draft.status === "待ち" })}
        {input("次回確認日", "followDate", { type: "date", disabled: !canEditProgress, required: draft.status === "待ち" })}
        {(canEditManagement && draft.id && draft.due !== detail.task.due) && input("期限の変更理由", "reason", { required: true })}
        <label className="serviceTasksWide">内容・進捗メモ<textarea rows={4} value={draft.note} disabled={!canEditProgress || busy} onChange={e => setField("note", e.target.value)} /></label>
        {canEditManagement && <>
          <label>関連記録<select value={draft.link?.kind || ""} disabled={busy} onChange={e => setField("link", e.target.value ? { kind: e.target.value, id: "" } : null)}>
            <option value="">なし</option>{Object.entries(linkTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          {draft.link && <label>関連記録（最近の記録またはID）<input required list="service-task-links" value={draft.link.id} disabled={busy} onChange={e => setField("link", { ...draft.link, id: e.target.value })} />
            <datalist id="service-task-links">{linkRecords.map(record => <option key={record.id} value={record.id} label={record.label} />)}</datalist>
          </label>}
        </>}
      </div>
      {detail?.task.link && <button type="button" onClick={() => openLink(detail.task.link).catch(error => setMessage(error.message))}>元の記録を開く</button>}
      {detail?.task.calendarEnabled && detail.task.due && !["完了", "中止"].includes(detail.task.status) &&
        <button type="button" onClick={() => onOpenCalendar(detail.task.due)}>期限をカレンダーで見る</button>}
      {draft.id && <p>作業完了日 {showDate(draft.completedDate)} ／ 確認日 {showDate(draft.confirmedDate)}</p>}
      {draft.source && <details><summary>取込元 {draft.source.sheet} {draft.source.row}行</summary><p>{draft.source.file}</p><pre>{draft.source.cells.map((cell, i) => String.fromCharCode(65 + i) + "  " + cell).join("\n")}</pre></details>}
      {canEditProgress && <div className="serviceTasksActions">
        <button className="primaryButton" type="submit" disabled={busy}>保存</button>
        {draft.id && <button type="button" disabled={busy || draft.status === "中止"} onClick={() => save("submit")}>作業完了</button>}
      </div>}
      {manager && detail?.task.status === "完了確認待ち" && <div className="serviceTasksActions">
        <button type="button" className="primaryButton" disabled={busy} onClick={() => save("confirm")}>確認して完了</button>
        {input("差戻しの理由", "reason")}
        <button type="button" disabled={busy || !draft.reason.trim()} onClick={() => save("return")}>差戻し</button>
      </div>}
      {detail?.history.length > 0 && <details><summary>変更履歴（最新25件）</summary><ol>{detail.history.map(entry => <li key={entry.id}>
        {dateTime(entry.at)} ／ {entry.actor.name} ／ {actionNames[entry.action]}
        {entry.before?.assignee !== entry.after.assignee && <div>担当者 {entry.before?.assigneeName || "—"} → {entry.after.assigneeName || "—"}</div>}
        {entry.before?.due !== entry.after.due && <div>期限 {entry.before?.due || "—"} → {entry.after.due || "—"}</div>}
        {entry.reason && <div>理由 {entry.reason}</div>}</li>)}</ol></details>}
    </form>}
    <section aria-label="業務一覧" aria-busy={loading}>
      {loading ? <p>読み込み中…</p> : !page.rows.length ? <p>該当する業務はありません。</p> :
        <div className="serviceTasksList">{page.rows.map(row => <button type="button" key={row.id} className="serviceTasksRow" onClick={() => open(row.id)} disabled={busy}>
          <strong className={"serviceTasksPriority priority-" + TASK_PRIORITIES.indexOf(row.priority)}>{row.priority}</strong>
          <span><strong>{row.name}</strong><small>{row.machine || "—"}</small></span>
          <span>{row.assigneeName || "担当未設定"}</span><span><small>期限</small>{showDate(row.due)}</span>
          <span>{row.status}</span><span><small>次の対応</small>{row.nextAction || "—"}</span>
          <span><small>次回確認日</small>{showDate(row.followDate)}</span>
        </button>)}</div>}
      <div className="serviceTasksActions">
        <button type="button" disabled={loading || cursorStack.length === 0} onClick={() => {
          setQuery({ ...query, cursor: cursorStack.at(-1), counts: false });
          setCursorStack(cursorStack.slice(0, -1));
        }}>前へ</button>
        <span>{cursorStack.length + 1}ページ</span>
        <button type="button" disabled={loading || !page.cursor} onClick={() => {
          setCursorStack([...cursorStack, query.cursor]);
          setQuery({ ...query, cursor: page.cursor, counts: false });
        }}>次へ</button>
      </div>
    </section>
    {manager && <details className="serviceTasksEditor">
      <summary>Excel取込プレビュー</summary>
      <label>やることまとめ.xlsx<input type="file" accept=".xlsx,.xlsm" onChange={loadPreview} /></label>
      {preview.length > 0 && <>
        <div className="serviceTasksActions">
          <span>{preview.length}行 ／ {previewPage + 1}ページ</span>
          <button type="button" disabled={busy} onClick={() => removePreviewRows()}>プレビューをクリア</button>
        </div>
        {duplicateCheck?.page !== previewPage && <p>登録済み候補を確認中…</p>}
        {duplicateCheck?.page === previewPage && duplicateCheck.incomplete && <p>候補が多いため、登録済みの業務も確認してください。</p>}
        <div className="serviceTasksList">{previewRows.map(row => {
          const matches = people.filter(person => person.name === row.assignee.trim());
          const assignee = matches.length === 1 ? matches[0].uid : "";
          const possible = row.repeated || (duplicateCheck?.page === previewPage && duplicateCheck.matches.includes(taskTitleKey(row.name)));
          return <article key={row.row} className="serviceTasksPreview">
            <strong>{row.row}行 {row.name || "業務名なし"}</strong>
            <p>担当者 {row.assignee || "—"} ／ 予定 {row.cells[5] || "—"} {row.cells[6]} ／ 実績 {row.cells[7] || "—"}</p>
            {row.notes && <p>{row.notes}</p>}
            <p>{[...row.issues, row.assignee && !assignee && "担当者を要確認", possible && "重複候補"].filter(Boolean).join(" ／ ")}</p>
            <div className="serviceTasksActions">
              <button type="button" disabled={busy || duplicateCheck?.page !== previewPage} onClick={() => {
                setDetail(null);
                setDraft({ ...blank, name: row.name, due: row.due, assignee, note: row.notes, source: row });
                setMessage("取込内容を確認して保存してください。");
              }}>内容を確認して登録</button>
              <button type="button" disabled={busy} onClick={() => removePreviewRows(row.row)}>取込対象から外す</button>
            </div>
          </article>;
        })}</div>
        <div className="serviceTasksActions">
          <button type="button" disabled={!previewPage} onClick={() => setPreviewPage(previewPage - 1)}>前へ</button>
          <button type="button" disabled={(previewPage + 1) * 25 >= preview.length} onClick={() => setPreviewPage(previewPage + 1)}>次へ</button>
        </div>
      </>}
    </details>}
  </section>;
}
