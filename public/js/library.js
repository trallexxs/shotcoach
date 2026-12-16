/**
 * Library — stores recorded clips and photos on the phone, in the browser's IndexedDB.
 *
 * Two object stores:
 *   - "clips":  small metadata records (date, duration, size, thumbnail)
 *   - "videos": the video files themselves, keyed by clip id
 * Listing reads only "clips", so the library opens fast even with big videos.
 *
 * Nothing is uploaded anywhere: clips stay in this browser on this phone until
 * the user deletes them (or clears the site's data).
 */

const DB_NAME = "shotcoach";
const DB_VERSION = 1;
const CLIPS = "clips";
const VIDEOS = "videos";

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("IndexedDB is not available"));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(CLIPS)) db.createObjectStore(CLIPS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(VIDEOS)) db.createObjectStore(VIDEOS);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Database is blocked by another tab"));
    });
    dbPromise.catch(() => {
      dbPromise = null; // allow a retry later
    });
  }
  return dbPromise;
}

/** Wraps an IDBTransaction in a promise that settles when it completes. */
function done(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error("Transaction aborted"));
  });
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Saves a clip. Throws if the browser can't store it (private mode, storage
 * full…) — the caller then offers to save it to the phone directly.
 * @returns {Promise<object>} the stored metadata
 */
export async function saveClip({ blob, mimeType, durationMs = 0, thumb = "", videoType = "", kind = "video" }) {
  const db = await openDb();
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const meta = { id, createdAt: Date.now(), kind, mimeType, durationMs, size: blob.size, thumb, videoType };
  const tx = db.transaction([CLIPS, VIDEOS], "readwrite");
  tx.objectStore(VIDEOS).put(blob, id);
  tx.objectStore(CLIPS).put(meta);
  await done(tx);
  requestPersistence();
  return meta;
}

/** All clips' metadata, newest first. */
export async function listClips() {
  const db = await openDb();
  const clips = await request(db.transaction(CLIPS, "readonly").objectStore(CLIPS).getAll());
  return clips.sort((a, b) => b.createdAt - a.createdAt);
}

/** The video file of a clip, or null. */
export async function getVideo(id) {
  const db = await openDb();
  return (await request(db.transaction(VIDEOS, "readonly").objectStore(VIDEOS).get(id))) || null;
}

export async function deleteClip(id) {
  const db = await openDb();
  const tx = db.transaction([CLIPS, VIDEOS], "readwrite");
  tx.objectStore(CLIPS).delete(id);
  tx.objectStore(VIDEOS).delete(id);
  await done(tx);
}

/** Asks the browser not to evict our clips when space runs low (best effort). */
let persistenceAsked = false;
async function requestPersistence() {
  if (persistenceAsked) return;
  persistenceAsked = true;
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {
    /* not critical */
  }
}
