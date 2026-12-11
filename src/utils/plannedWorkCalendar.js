export function buildPlannedWorkCalendar(calendarEvents, plannedWorks) {
  const workIds = new Set(plannedWorks.map(work => work.id));
  const manualEvents = calendarEvents
    .filter(event => !workIds.has(event.plannedWorkId))
    .map(event => ({
      ...event,
      sourceId: event.id,
      sourceType: "calendar",
      page: "calendar",
      deletable: true,
    }));
  const plannedWorkEvents = plannedWorks.filter(work => work.date).map(work => ({
    id: `planned-${work.id}`,
    sourceId: work.id,
    sourceType: "plannedWorks",
    page: "work",
    date: work.date,
    time: "",
    title: `計画工事：${work.title || work.equipment || "工事"}`,
    detail: [work.equipment, work.purpose, work.detail, work.status].filter(Boolean).join(" / "),
    owner: work.owner || "",
    importance: "重要",
    category: "計画工事",
    image: work.image || "",
    deletable: false,
  }));
  return { manualEvents, plannedWorkEvents };
}
