export function groupMaintenanceRows(rows, machineFor, lastDoneFor, today) {
  const groups = new Map();
  for (const row of rows) {
    const { line, equipment } = machineFor(row);
    const key = JSON.stringify([line, equipment]);
    if (!groups.has(key)) {
      groups.set(key, { key, line, equipment, rows: [], overdue: 0, soon: 0, undated: 0, doneToday: 0 });
    }
    const group = groups.get(key);
    group.rows.push(row);
    if (row.daysLeft === "") group.undated++;
    else if (row.daysLeft < 0) group.overdue++;
    else if (row.daysLeft <= 7) group.soon++;
    if (lastDoneFor(row) === today) group.doneToday++;
  }
  return [...groups.values()];
}
