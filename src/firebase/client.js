import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect } from 'firebase/auth';
import { getDatabase, ref, push, set, get, onValue, onChildAdded, onDisconnect, remove, update, runTransaction } from 'firebase/database';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const isConfigured = Object.values(config).every(Boolean);
const app = isConfigured ? initializeApp(config) : null;
export const auth = app ? getAuth(app) : null;
export const db = app ? getDatabase(app) : null;

export async function googleSignIn() {
  if (!auth) throw new Error('Add Firebase settings to .env.local first.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { return await signInWithPopup(auth, provider); }
  catch (error) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(error.code)) {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw error;
  }
}

export function registerDevice(pairCode, uid, onStatus = () => {}) {
  const deviceRef = ref(db, `devices/${pairCode}`);
  const value = { uid, since: Date.now() };
  const connected = ref(db, '.info/connected');
  let registering = false;
  const unsubscribe = onValue(connected, async (snap) => {
    if (!snap.val()) return;
    if (registering) return;
    registering = true;
    onStatus('connecting');
    try {
      // Create the owner record first. The disconnect cleanup rule checks the
      // existing record's uid, so registering cleanup before this write fails.
      await set(deviceRef, value);
      await onDisconnect(deviceRef).remove();
      onStatus('online');
    } catch (error) {
      console.error('Telepety presence registration failed:', error);
      onStatus('error', error);
    } finally {
      registering = false;
    }
  });
  return async () => { unsubscribe(); await remove(deviceRef).catch(() => {}); };
}

export const listenForIncoming = (pairCode, callback, onError = () => {}) => onChildAdded(
  ref(db, `inboxByCode/${pairCode}`),
  (snap) => callback(snap.key, snap.val()),
  onError,
);
export const listenToCall = (callId, callback) => onValue(ref(db, `calls/${callId}`), (snap) => callback(snap.val()));
export const listenToOffer = (callId, callback) => onValue(ref(db, `calls/${callId}/offer`), (snap) => callback(snap.val()));
export const listenToAnswer = (callId, callback) => onValue(ref(db, `calls/${callId}/answer`), (snap) => callback(snap.val()));
export const listenToCandidates = (callId, side, callback) => onChildAdded(ref(db, `calls/${callId}/candidates/${side}`), (snap) => callback(snap.val()));
export const writeOffer = (callId, offer) => set(ref(db, `calls/${callId}/offer`), offer);
export const writeAnswer = (callId, answer) => set(ref(db, `calls/${callId}/answer`), answer);
export const addCandidate = (callId, side, candidate) => push(ref(db, `calls/${callId}/candidates/${side}`), candidate);
export const setCallStatus = (callId, status) => set(ref(db, `calls/${callId}/status`), status);
export const sendControl = (callId, command) => update(ref(db, `calls/${callId}/control`), { ...command, sentAt: Date.now() });
export const listenToControl = (callId, callback) => onValue(ref(db, `calls/${callId}/control`), (snap) => callback(snap.val()));

const ROBOT_CMD_MAP = { forward: 'F', back: 'B', left: 'L', right: 'R', stop: 'S' };

// The Telepety device claims robot control only after accepting a call.
export const setRobotActiveCall = (callId) => set(ref(db, 'robot/activeCallId'), callId);

// Use a transaction so an older call cannot clear a newer call's claim.
export async function clearRobotActiveCall(callId) {
  if (!db || !callId) return;
  await runTransaction(ref(db, 'robot/activeCallId'), (activeCallId) =>
    activeCallId === callId ? null : undefined,
  );
}

export const sendRobotCmd = (direction) => {
  if (!db) return Promise.resolve();
  const cmd = ROBOT_CMD_MAP[direction] || 'S';
  // Keep cmd as a single character for simple ESP32 parsing, while commandAt
  // changes on each hold refresh so the ESP32 can run a safe stale-command timer.
  if (cmd === 'S') {
    return set(ref(db, 'robot/cmd'), cmd)
      .then(() => set(ref(db, 'robot/commandAt'), Date.now()));
  }
  return update(ref(db, 'robot'), { cmd, commandAt: Date.now() });
};
export async function beginCall(pairCode, caller) {
  const deviceSnap = await get(ref(db, `devices/${pairCode}`));
  const calleeUid = deviceSnap.val()?.uid;
  if (!calleeUid) throw Object.assign(new Error('That pairing code is offline or incorrect.'), { code: 'not-found' });
  if (calleeUid === caller.uid) throw Object.assign(new Error('Use a different Google account for the caller phone.'), { code: 'failed-precondition' });
  const callRef = push(ref(db, 'calls'));
  const callId = callRef.key;
  const createdAt = Date.now();
  const record = { callerUid: caller.uid, calleeUid, pairCode, callerName: caller.displayName || 'Caller', status: 'ringing', createdAt };
  await update(ref(db), {
    [`calls/${callId}`]: record,
    [`inboxByCode/${pairCode}/${callId}`]: { callerUid: caller.uid, calleeUid, callerName: record.callerName, createdAt },
  });
  return { callId };
}
export async function finishCall(callId, status = 'ended', pairCode = '') {
  const updates = { [`calls/${callId}/status`]: status };
  if (pairCode) updates[`inboxByCode/${pairCode}/${callId}`] = null;
  await update(ref(db), updates);
}
