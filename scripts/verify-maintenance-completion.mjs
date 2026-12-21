import assert from "node:assert/strict";
import { initializeApp as initializeAdmin, deleteApp as deleteAdmin } from "firebase-admin/app";
import { getAuth as adminAuth } from "firebase-admin/auth";
import { getFirestore as adminFirestore } from "firebase-admin/firestore";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { collection, connectFirestoreEmulator, deleteDoc, doc, getDocs, getFirestore, setDoc } from "firebase/firestore";
import { recordMaintenanceCompletion } from "../src/utils/maintenanceCompletion.js";

const projectId = "demo-miyama";
assert.equal(process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT, projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18293");
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:19307");

const admin = initializeAdmin({ projectId });
const client = initializeApp({ projectId, apiKey: "demo-key" });
const db = getFirestore(client);
const auth = getAuth(client);
connectFirestoreEmulator(db, "127.0.0.1", 18293);
connectAuthEmulator(auth, "http://127.0.0.1:19307", { disableWarnings: true });
const password = "local-test-password";
const operator = { uid: "maintenance-operator", name: "担当者（デモ）" };
const viewer = { uid: "maintenance-viewer", name: "閲覧（デモ）" };
const schedulePatch = (part, edits) => {
  const next = new Date(edits.lastDate + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + part.cycle);
  return { ...edits, nextDate: next.toISOString().slice(0, 10) };
};

try {
  const store = adminFirestore(admin);
  for (const [actor, readOnly] of [[operator, false], [viewer, true]]) {
    await adminAuth(admin).createUser({ uid: actor.uid, email: actor.uid + "@miyama.test", password });
    await store.doc("users/" + actor.uid).set({ active: true, role: "operator", name: actor.name, readOnly });
  }
  await store.doc("parts/demo-inspection").set({
    equipment: "78-060", sectionName: "パーツフィーダ", maintenanceType: "点検",
    isMaintenanceTarget: true, maintenanceDetail: "樹脂コーティングを確認する。", cycle: 30, lastDate: "2026-11-21",
  });
  await signInWithEmailAndPassword(auth, operator.uid + "@miyama.test", password);
  const row = { id: "demo-inspection" };
  const at = new Date("2026-12-20T16:00:00Z");
  const results = await Promise.allSettled([
    recordMaintenanceCompletion(db, row, operator, schedulePatch, at),
    recordMaintenanceCompletion(db, row, operator, schedulePatch, at),
  ]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.find(result => result.status === "rejected").reason.message, "maintenance-already-updated");
  const saved = results.find(result => result.status === "fulfilled").value;
  assert.equal(saved.lastDate, "2026-12-21");
  assert.equal(saved.nextDate, "2027-01-20");
  assert.equal(saved.lastMaintenanceActorName, operator.name);
  assert.equal(saved.maintenanceDetail, "樹脂コーティングを確認する。");
  const history = collection(db, "parts", row.id, "maintenanceHistory");
  const entries = await getDocs(history);
  assert.equal(entries.size, 1);
  assert.equal(entries.docs[0].get("actorUid"), operator.uid);
  assert.equal(entries.docs[0].get("date"), saved.lastDate);
  assert.ok(entries.docs[0].get("at").toMillis() > 0);
  await assert.rejects(setDoc(doc(history), { ...entries.docs[0].data(), actorUid: "someone-else" }), { code: "permission-denied" });
  await assert.rejects(deleteDoc(entries.docs[0].ref), { code: "permission-denied" });
  const second = await recordMaintenanceCompletion(db, { ...saved, id: row.id }, operator, schedulePatch,
    new Date("2027-01-20T03:00:00Z"));
  assert.equal(second.lastDate, "2027-01-20");
  assert.equal(second.nextDate, "2027-02-19");
  const dates = (await getDocs(history)).docs.map(entry => entry.get("date")).sort();
  assert.deepEqual(dates, ["2026-12-21", "2027-01-20"]);
  await signInWithEmailAndPassword(auth, viewer.uid + "@miyama.test", password);
  await assert.rejects(recordMaintenanceCompletion(db, { ...second, id: row.id }, viewer, schedulePatch, at), { code: "permission-denied" });
  assert.equal((await getDocs(history)).size, 2);
  console.log("PASS: Tokyo execution date, next due date, actor, immutable history, concurrent completion and read-only user.");
} finally {
  await deleteApp(client);
  await deleteAdmin(admin);
}
