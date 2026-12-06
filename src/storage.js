// IndexedDB v2 & localStorage persistence layer (handles, curation, mediaMeta, sessions, driveCache)

import {
  DEFAULT_PREFS, PREFS_KEY, FAVS_KEY,
  IDB_NAME, IDB_VERSION, IDB_STORE, IDB_CURATION, IDB_META, IDB_SESSIONS, IDB_SOUNDS
} from "./config.js";
import { clamp } from "./utils.js";

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : { ...DEFAULT_PREFS };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
}

export function loadFavs() {
  try {
    const raw = localStorage.getItem(FAVS_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function saveFavsToStorage(favorites) {
  try { localStorage.setItem(FAVS_KEY, JSON.stringify([...favorites])); } catch {}
}

export function openHandleDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no idb"));
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      if (!db.objectStoreNames.contains(IDB_CURATION)) db.createObjectStore(IDB_CURATION, { keyPath: "path" });
      if (!db.objectStoreNames.contains(IDB_META)) db.createObjectStore(IDB_META, { keyPath: "path" });
      if (!db.objectStoreNames.contains(IDB_SESSIONS)) db.createObjectStore(IDB_SESSIONS, { keyPath: "folder" });
      if (!db.objectStoreNames.contains(IDB_SOUNDS)) db.createObjectStore(IDB_SOUNDS, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLastDirHandle(handle) {
  try {
    const db = await openHandleDB();
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(handle, "lastDir");
    db.close();
  } catch {}
}

export async function loadLastDirHandle() {
  try {
    const db = await openHandleDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get("lastDir");
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); resolve(null); };
    });
  } catch {
    return null;
  }
}

export function sanitizeCurationRecord(rec) {
  return {
    path: String(rec.path || ""),
    rating: clamp(Number(rec.rating) || 0, 0, 5),
    tags: [...new Set((rec.tags || []).map((t) => String(t).trim()).filter(Boolean))],
    albums: [...new Set((rec.albums || []).map((a) => String(a).trim()).filter(Boolean))],
    note: String(rec.note || ""),
    hidden: !!rec.hidden
  };
}

export async function hydrateCurationMap(curationMap) {
  try {
    const db = await openHandleDB();
    const rows = await new Promise((resolve) => {
      const tx = db.transaction(IDB_CURATION, "readonly");
      const req = tx.objectStore(IDB_CURATION).getAll();
      req.onsuccess = () => { db.close(); resolve(req.result || []); };
      req.onerror = () => { db.close(); resolve([]); };
    });
    curationMap.clear();
    for (const r of rows) {
      if (r && r.path) curationMap.set(r.path, r);
    }
  } catch {}
}

export async function persistCurationBatch(curationMap, records) {
  if (!records || !records.length) return [];
  const cleaned = [];
  for (const rec of records) {
    const clean = sanitizeCurationRecord(rec);
    const isEmpty = clean.rating === 0 && !clean.tags.length && !clean.albums.length && !clean.note && !clean.hidden;
    if (isEmpty) curationMap.delete(clean.path);
    else curationMap.set(clean.path, clean);
    cleaned.push({ clean, isEmpty });
  }
  try {
    const db = await openHandleDB();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_CURATION, "readwrite");
      const store = tx.objectStore(IDB_CURATION);
      for (const { clean, isEmpty } of cleaned) {
        if (isEmpty) store.delete(clean.path);
        else store.put(clean);
      }
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    });
  } catch {}
  return cleaned.map((x) => x.clean);
}

export async function hydrateMetaMap(metaMap) {
  try {
    const db = await openHandleDB();
    const rows = await new Promise((resolve) => {
      const tx = db.transaction(IDB_META, "readonly");
      const req = tx.objectStore(IDB_META).getAll();
      req.onsuccess = () => { db.close(); resolve(req.result || []); };
      req.onerror = () => { db.close(); resolve([]); };
    });
    metaMap.clear();
    for (const r of rows) {
      if (r && r.path) metaMap.set(r.path, r);
    }
  } catch {}
}

export async function persistMetaBatch(metaMap, records) {
  if (!records || !records.length) return;
  for (const r of records) {
    if (r && r.path) metaMap.set(r.path, { ...(metaMap.get(r.path) || {}), ...r });
  }
  try {
    const db = await openHandleDB();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_META, "readwrite");
      const store = tx.objectStore(IDB_META);
      for (const r of records) {
        if (r && r.path) store.put(metaMap.get(r.path));
      }
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    });
  } catch {}
}

export async function putSessionRecord(record) {
  try {
    const db = await openHandleDB();
    const tx = db.transaction(IDB_SESSIONS, "readwrite");
    tx.objectStore(IDB_SESSIONS).put(record);
    db.close();
  } catch {}
}

export async function getSessionRecord(key) {
  try {
    const db = await openHandleDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_SESSIONS, "readonly");
      const req = tx.objectStore(IDB_SESSIONS).get(key);
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); resolve(null); };
    });
  } catch {
    return null;
  }
}

export async function saveCustomSoundRecord(record) {
  try {
    const db = await openHandleDB();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_SOUNDS, "readwrite");
      tx.objectStore(IDB_SOUNDS).put(record);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadCustomSoundRecords() {
  try {
    const db = await openHandleDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_SOUNDS, "readonly");
      const req = tx.objectStore(IDB_SOUNDS).getAll();
      req.onsuccess = () => { db.close(); resolve(req.result || []); };
      req.onerror = () => { db.close(); resolve([]); };
    });
  } catch {
    return [];
  }
}

export async function deleteCustomSoundRecord(id) {
  try {
    const db = await openHandleDB();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_SOUNDS, "readwrite");
      tx.objectStore(IDB_SOUNDS).delete(id);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    });
    return true;
  } catch {
    return false;
  }
}
