import { useEffect, useState } from "react";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { db } from "../firebase";

export default function MaintenanceHistory({ partId, completionId, english }) {
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!expanded) return;
    let active = true;
    const history = collection(db, "parts", partId, "maintenanceHistory");
    getDocs(query(history, orderBy("at", "desc"), limit(20))).then(snapshot => {
      if (active) setResult({ completionId, entries: snapshot.docs.map(row => ({ id: row.id, ...row.data() })) });
    }).catch(() => {
      if (active) setResult({ completionId, error: true });
    });
    return () => { active = false; };
  }, [expanded, partId, completionId]);
  const current = result?.completionId === completionId ? result : null;
  return <details onToggle={event => setExpanded(event.currentTarget.open)} style={{ marginTop: 12 }}>
    <summary>{english ? "Execution history (latest 20)" : "実施履歴（最新20件）"}</summary>
    {!current ? <p>{english ? "Loading…" : "読み込み中…"}</p>
      : current.error ? <p role="alert">{english ? "Could not load the history." : "実施履歴を読み込めませんでした。"}</p>
        : current.entries.length ? <ul>
          {current.entries.map(entry => <li key={entry.id}>
            {entry.date} / {entry.actorName} / {english ? "Next due date" : "次回実施日"} {entry.nextDate || "—"}
          </li>)}
        </ul> : <p>{english ? "No execution history yet." : "実施履歴はありません。"}</p>}
  </details>;
}
