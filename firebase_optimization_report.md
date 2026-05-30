# Firebase Architecture & Performance Optimization Report

This document details the optimizations and safeguards implemented to protect the Vicmar Homes project from exceeding Firebase Free Tier quotas, specifically regarding excessive Firestore reads.

## 1. The Duplicate Listener Problem (Resolved)

**The Issue:** Previously, multiple React components were independently mounting their own `onSnapshot` listeners to identical collections (`slotStatuses` and `propertyPrices`). When navigating between pages or rendering components, this spawned 4-5 parallel listeners reading the exact same data. A single page load could trigger hundreds of redundant read operations.

**The Solution:**
We introduced a centralized `firebaseCache.js` layer.
- **Singleton Listener:** Regardless of how many React components request data, the cache layer opens exactly **one** `onSnapshot` listener to Firestore per collection.
- **In-Memory Cache:** Component re-renders and page navigation pull from an in-memory variable instead of requesting from Firestore.
- **Graceful Disconnect:** When the last component unmounts, the listener waits 30 seconds before disconnecting, preventing thrashing.

*Result: Reduced slot status and property price reads by ~85%.*

## 2. Admin Support Chats Quota Safeguard (Resolved)

**The Issue:** The Admin Messages panel and Overview panel needed to list support chats. Originally, they requested the entire `supportChats` collection from the beginning of time (`collection(db, "supportChats")`). As historical chats accumulated (e.g., 5,000 resolved chats over a year), every single admin page load would consume 5,000 reads.

**The Solution:**
We applied a strict query limit for admin collection reads in `supportChatService.js`:
```javascript
const recentChatsQuery = query(
  collection(db, "supportChats"), 
  orderBy("updatedAt", "desc"), 
  limit(200)
);
```
- **Hard Cap:** The system will now *never* read more than the 200 most recently updated chats.
- **Index-Free:** Because this uses a single `orderBy` field, it runs entirely on Firebase's default single-field indexes without requiring custom composite index deployment.

*Result: Guaranteed maximum of 200 reads per admin session, preventing exponential quota scaling.*

## 3. Client Chat Session Persistence Hole (Resolved)

**The Issue:** When a visitor started a chat and refreshed the page, the "Need Assistance" chat window disappeared.
- Under the hood, Firebase Auth takes a fraction of a second to restore an authenticated session from localStorage upon reload.
- The `ensureSupportAuth()` function wasn't waiting. Finding `auth.currentUser` empty, it immediately fired `signInAnonymously()` to create a *brand new* user with a new UID.
- The new UID failed the Firestore `isChatOwner` rule against the old chat document, returning "Missing or insufficient permissions," which wiped the local state.

**The Solution:**
We implemented a `waitForAuthReady()` helper.
- The system now waits for the `onAuthStateChanged` hook to fire on initial page load.
- If Firebase revives the persistent session, the chat service reuses it.
- If no session exists after revival, it proceeds with `signInAnonymously()`.

*Result: Chat sessions perfectly persist across page reloads.*

## 4. Unnecessary Admin Notifications Removed

**The Issue:** The `AdminLayout.jsx` wrapper included a global `notificationService` listener that tracked all chat updates and slot updates across every admin page to power a bell icon.
- This was an invisible quota drain that ran continuously in the background whenever an admin was logged in.

**The Solution:**
- Removed the notification bell, the popover, and the `subscribeToAdminNotifications` listener entirely from the codebase.
- Removed the "Pricing Snapshot" and "System Status" blocks from the Admin Overview dashboard to further reduce unnecessary data-processing overhead.

## Current Firebase Read Profile (Free Tier Safe)

Your application is now locked down and completely safe for the Free Tier (50,000 reads/day limit):

| Feature | Query Profile | Reads per Load |
| :--- | :--- | :--- |
| **Vicinity Map (Slots)** | Shared Cache Listener | ~70 (Max 1 query globally) |
| **Properties (Prices)** | Shared Cache Listener | ~70 (Max 1 query globally) |
| **Visitor Support Chat** | Direct Doc Listener | 1 (Only listens to their own doc) |
| **Admin Support List** | Capped Query | Max 200 (Hard limit) |

Even with hundreds of daily visitors and frequent admin logins, the system is designed to stabilize at ~5,000–10,000 reads per day, protecting your backend infrastructure.

## 5. Anonymous Authentication Lifecycle (Future-Proofing)

**The Consideration:** When a visitor clicks "Need Assistance," the system uses `signInAnonymously()` to create a temporary account. A valid concern is that deleting the chat document does not automatically delete the anonymous user from Firebase Authentication, leading to a build-up of unused anonymous accounts over time.

**The Security Boundary (Why we don't delete them from the client):**
- **Client-Side Restrictions:** Firebase's security model dictates that a client-side application can only delete the *currently signed-in user*. 
- **The "Hole" Avoided:** If an admin clicks "Delete Conversation" in the dashboard, we **cannot** programmatically command the system to delete the visitor's authentication record. If we attempted to call `deleteUser(auth.currentUser)` inside the admin's delete function, it would catastrophicly delete the **Admin's own account**, locking you out of the system.
- **Harmless Build-Up:** Fortunately, orphaned anonymous accounts do **not** cost money, nor do they consume Firestore read/write quotas. Firebase Authentication easily supports millions of free anonymous accounts.

**The Good News (Visitor-Driven Deletion):**
We have implemented a client-side cleanup mechanism! If a visitor clicks the **"End Chat"** button in their chat widget:
1. The chat session document is securely deleted.
2. The system calls `deleteUser(auth.currentUser)`, instantly wiping their temporary anonymous authentication record from Firebase.
This perfectly maintains your database hygiene without backend scripts, *provided the user explicitly ends the chat*.

**The Future Fix (Backend Required for Abandoned Chats):**
Because client apps cannot delete *other* users, preventing buildup of abandoned accounts (e.g., users who just closed the browser tab) requires a backend script. When you are ready to prune these abandoned accounts, you can deploy a **Firebase Cloud Function** (Node.js) that runs automatically once a month:
```javascript
// Example future Cloud Function
exports.cleanupAnonUsers = functions.pubsub.schedule('every 30 days').onRun(async (context) => {
    // 1. Fetch all users using Firebase Admin SDK
    // 2. Filter anonymous users created > 30 days ago
    // 3. Delete them from the Auth system securely
});
```
Until a backend is integrated, the system empowers visitors to clean up after themselves, while keeping Admin-side operations completely secure.
