/**
 * Centralized Firebase Firestore Cache Layer
 *
 * Ensures only ONE onSnapshot listener per collection runs at any time,
 * regardless of how many components subscribe. This dramatically reduces
 * Firestore read operations by eliminating duplicate listeners.
 *
 * Features:
 * - Single listener per collection shared across all consumers
 * - In-memory cache serves data instantly on re-subscribe (0 extra reads)
 * - Automatic Firestore listener cleanup after a grace period when all
 *   subscribers disconnect
 * - Configurable grace period per collection
 */

import { collection, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";

/**
 * Default grace period (ms) before detaching a Firestore listener
 * after the last subscriber unsubscribes. Prevents rapid attach/detach
 * cycles when navigating between pages.
 */
const DEFAULT_DETACH_GRACE_MS = 30_000;

/**
 * @typedef {Object} CacheEntry
 * @property {Function|null} unsubscribeFirestore - Firestore unsubscribe fn
 * @property {Set<Function>} subscribers - Active onChange callbacks
 * @property {Set<Function>} errorSubscribers - Active onError callbacks
 * @property {Object|null} latestSnapshot - Latest parsed data
 * @property {number} lastUpdatedAt - Timestamp of last snapshot
 * @property {number|null} detachTimerId - Grace period timer id
 * @property {boolean} listenerActive - Whether Firestore listener is running
 */

/** @type {Map<string, CacheEntry>} */
const cacheStore = new Map();

/**
 * Get or create a cache entry for a collection.
 * @param {string} collectionName
 * @returns {CacheEntry}
 */
function getOrCreateEntry(collectionName) {
  if (!cacheStore.has(collectionName)) {
    cacheStore.set(collectionName, {
      unsubscribeFirestore: null,
      subscribers: new Set(),
      errorSubscribers: new Set(),
      latestSnapshot: null,
      lastUpdatedAt: 0,
      detachTimerId: null,
      listenerActive: false,
    });
  }

  return cacheStore.get(collectionName);
}

/**
 * Start the Firestore onSnapshot listener for a collection if not already running.
 * @param {string} collectionName
 * @param {function} [snapshotTransformer] - Optional function to transform the raw
 *   Firestore QuerySnapshot into the data shape subscribers expect. If not provided,
 *   the raw snapshot is passed through.
 */
function ensureListenerActive(collectionName, snapshotTransformer) {
  const entry = getOrCreateEntry(collectionName);

  // Cancel any pending detach
  if (entry.detachTimerId !== null) {
    clearTimeout(entry.detachTimerId);
    entry.detachTimerId = null;
  }

  if (entry.listenerActive) {
    return;
  }

  const collectionRef = collection(db, collectionName);

  entry.unsubscribeFirestore = onSnapshot(
    collectionRef,
    (snapshot) => {
      const data = snapshotTransformer ? snapshotTransformer(snapshot) : snapshot;
      entry.latestSnapshot = data;
      entry.lastUpdatedAt = Date.now();

      // Fan-out to all subscribers
      for (const callback of entry.subscribers) {
        try {
          callback(data, snapshot);
        } catch (err) {
          console.error(`[firebaseCache] Subscriber error for "${collectionName}":`, err);
        }
      }
    },
    (error) => {
      console.error(`[firebaseCache] Listener error for "${collectionName}":`, error);

      for (const errorCallback of entry.errorSubscribers) {
        try {
          errorCallback(error);
        } catch (err) {
          // Swallow subscriber errors
        }
      }
    },
  );

  entry.listenerActive = true;
}

/**
 * Schedule detaching the Firestore listener after a grace period.
 * @param {string} collectionName
 * @param {number} [graceMs]
 */
function scheduleDetach(collectionName, graceMs = DEFAULT_DETACH_GRACE_MS) {
  const entry = cacheStore.get(collectionName);
  if (!entry) return;

  // Don't detach if there are still subscribers
  if (entry.subscribers.size > 0) return;

  // Cancel any existing timer
  if (entry.detachTimerId !== null) {
    clearTimeout(entry.detachTimerId);
  }

  entry.detachTimerId = setTimeout(() => {
    entry.detachTimerId = null;

    // Re-check: subscribers may have re-attached during grace period
    if (entry.subscribers.size > 0) return;

    if (entry.unsubscribeFirestore) {
      entry.unsubscribeFirestore();
      entry.unsubscribeFirestore = null;
    }

    entry.listenerActive = false;
    // Keep latestSnapshot in memory so re-subscribing is instant
  }, graceMs);
}

/**
 * Subscribe to a cached Firestore collection. Only one onSnapshot listener
 * runs per collection regardless of how many subscribers exist.
 *
 * @param {string} collectionName - Firestore collection name
 * @param {Function} onChange - Called with the transformed data on every update
 * @param {Function} [onError] - Called on Firestore listener errors
 * @param {Object} [options]
 * @param {function} [options.snapshotTransformer] - Transform raw QuerySnapshot to data shape
 * @param {number} [options.detachGraceMs] - Grace period before detaching listener (default 30s)
 * @returns {Function} Unsubscribe function
 */
export function subscribeToCachedCollection(collectionName, onChange, onError, options = {}) {
  const { snapshotTransformer, detachGraceMs = DEFAULT_DETACH_GRACE_MS } = options;
  const entry = getOrCreateEntry(collectionName);

  // Register subscriber
  entry.subscribers.add(onChange);
  if (onError) {
    entry.errorSubscribers.add(onError);
  }

  // Serve cached data immediately if available (0 reads)
  if (entry.latestSnapshot !== null) {
    try {
      onChange(entry.latestSnapshot);
    } catch (err) {
      console.error(`[firebaseCache] Initial callback error for "${collectionName}":`, err);
    }
  }

  // Ensure the Firestore listener is running
  ensureListenerActive(collectionName, snapshotTransformer);

  // Return unsubscribe function
  return () => {
    entry.subscribers.delete(onChange);
    if (onError) {
      entry.errorSubscribers.delete(onError);
    }

    if (entry.subscribers.size === 0) {
      scheduleDetach(collectionName, detachGraceMs);
    }
  };
}

/**
 * Get the current cached data for a collection without subscribing.
 * Returns null if no data has been cached yet.
 *
 * @param {string} collectionName
 * @returns {{ data: any, age: number } | null}
 */
export function getCachedCollectionData(collectionName) {
  const entry = cacheStore.get(collectionName);
  if (!entry || entry.latestSnapshot === null) {
    return null;
  }

  return {
    data: entry.latestSnapshot,
    age: Date.now() - entry.lastUpdatedAt,
  };
}

/**
 * Force-clear the cache for a collection. Useful for logout scenarios.
 * @param {string} collectionName
 */
export function clearCollectionCache(collectionName) {
  const entry = cacheStore.get(collectionName);
  if (!entry) return;

  if (entry.detachTimerId !== null) {
    clearTimeout(entry.detachTimerId);
    entry.detachTimerId = null;
  }

  if (entry.unsubscribeFirestore) {
    entry.unsubscribeFirestore();
    entry.unsubscribeFirestore = null;
  }

  entry.listenerActive = false;
  entry.latestSnapshot = null;
  entry.lastUpdatedAt = 0;
  entry.subscribers.clear();
  entry.errorSubscribers.clear();
}

/**
 * Clear all cached collections. Call on logout.
 */
export function clearAllCaches() {
  for (const collectionName of cacheStore.keys()) {
    clearCollectionCache(collectionName);
  }

  cacheStore.clear();
}
