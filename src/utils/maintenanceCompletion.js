import { collection, doc, runTransaction, serverTimestamp } from "firebase/firestore";

const japanDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" });

export async function recordMaintenanceCompletion(db, row, actor, schedulePatch, now = new Date()) {
  const ref = doc(db, "parts", row.id);
  const entry = doc(collection(ref, "maintenanceHistory"));
  const date = japanDate.format(now);

  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(ref);
    const latest = snapshot.data();
    if (!latest?.isMaintenanceTarget) throw new Error("not-maintenance-target");
    if ((latest.lastMaintenanceCompletionId || "") !== (row.lastMaintenanceCompletionId || "")) {
      throw new Error("maintenance-already-updated");
    }

    const patch = {
      ...schedulePatch(latest, { lastDate: date, result: "OK" }),
      lastMaintenanceCompletionId: entry.id,
      lastMaintenanceActorName: actor.name,
    };
    transaction.update(ref, patch);
    transaction.set(entry, {
      date,
      nextDate: patch.nextDate,
      type: latest.maintenanceType || latest.category || "交換",
      actorUid: actor.uid,
      actorName: actor.name,
      at: serverTimestamp(),
    });
    return { ...latest, ...patch };
  });
}
