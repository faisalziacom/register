/* College Timetable — Firebase sync (optional, online only).
 *
 * Uses the Firebase Web SDK (compat builds) loaded from Google's CDN.
 * Sync needs the internet anyway, so loading the SDK on demand is fine;
 * if it cannot load, the app simply stays offline — nothing breaks.
 * No Project ID, API key or credential is invented here: the config comes
 * only from firebase-config.json, which Faisal fills in himself.
 * Super Admin: faisalzia.com@gmail.com (Google sign-in, when online).
 *
 * Firestore layout (Spark plan, no billing):
 *   collection "timetable" / document "state"  — the whole timetable JSON,
 *   with { updatedAt, updatedBy } so last-write-wins on conflict.
 *   collection "timetable" / document "meta"   — publish notices (optional).
 */
(function () {
  'use strict';

  var firebaseApp = null;
  var db = null;
  var auth = null;
  var config = null;
  var statusCb = function () {};
  var SDK_URLS = [
    'https://www.gstatic.com/firebasejs/11.6.0/firebase-app-compat.js',
    'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth-compat.js',
    'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore-compat.js',
  ];

  function setStatus(text, online) { statusCb(text, !!online); }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = function () { reject(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  async function init(cfg, onStatus) {
    config = cfg;
    if (onStatus) statusCb = onStatus;
    if (!cfg || !cfg.projectId) { setStatus('Working offline — Firebase not connected', false); return false; }
    try {
      for (var i = 0; i < SDK_URLS.length; i++) await loadScript(SDK_URLS[i]);
      if (!window.firebase) throw new Error('Firebase SDK did not load.');
      if (!firebase.apps.length) firebaseApp = firebase.initializeApp(cfg);
      else firebaseApp = firebase.app();
      db = firebase.firestore();
      auth = firebase.auth();
      setStatus('Firebase connected — ' + cfg.projectId + ' (not signed in)', true);
      return true;
    } catch (e) {
      console.warn('Firebase init failed, staying offline:', e);
      setStatus('Working offline — Firebase could not connect (' + (e.message || e) + ')', false);
      return false;
    }
  }

  function isReady() { return !!(db && firebaseApp); }
  function currentUser() { return auth && auth.currentUser ? auth.currentUser : null; }

  async function signInWithGoogle() {
    if (!auth) throw new Error('Firebase is not connected. Add your Project ID in Settings first.');
    var provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ login_hint: 'faisalzia.com@gmail.com' });
    try {
      var result = await auth.signInWithPopup(provider);
      setStatus('Signed in as ' + (result.user && result.user.email || ''), true);
      return result.user;
    } catch (e) {
      // Popups are unreliable inside Electron; the user can sign in via the
      // web app instead, and sync still works with the project's API key
      // under the Firestore rules they set. Report the failure plainly.
      throw new Error('Google sign-in popup did not complete in the desktop app (' + (e.message || e) + '). Sync can still run; sign in via the web app if you need a named account.');
    }
  }

  function signOut() { return auth ? auth.signOut() : Promise.resolve(); }

  /** Push local state to Firestore. Returns {ok, updatedAt} or throws. */
  async function pushState(state) {
    if (!isReady()) throw new Error('Firebase is not connected.');
    var payload = { updatedAt: state.updatedAt || new Date().toISOString(), updatedBy: currentUser() ? currentUser().email : 'faisalzia.com@gmail.com', data: JSON.stringify(state) };
    await db.collection('timetable').doc('state').set(payload, { merge: true });
    setStatus('Synced to Firebase — ' + config.projectId, true);
    return { ok: true, updatedAt: payload.updatedAt };
  }

  /** Pull remote state. Returns the state object, or null when nothing is stored yet. */
  async function pullState() {
    if (!isReady()) throw new Error('Firebase is not connected.');
    var snap = await db.collection('timetable').doc('state').get();
    if (!snap.exists) return null;
    var doc = snap.data();
    if (!doc || !doc.data) return null;
    try { return JSON.parse(doc.data); } catch (e) { return null; }
  }

  /**
   * Sync with last-write-wins: whichever copy (local or cloud) has the newer
   * updatedAt wins; the loser is overwritten. Never merges cell-by-cell,
   * so a timetable can never come back half-synced.
   * Returns 'pushed' | 'pulled' | 'up-to-date' | 'offline'.
   */
  async function sync(localState, onRemoteState) {
    if (!isReady()) return 'offline';
    try {
      var remote = await pullState();
      if (!remote) { await pushState(localState); return 'pushed'; }
      var localTime = new Date(localState.updatedAt || 0).getTime();
      var remoteTime = new Date(remote.updatedAt || 0).getTime();
      if (remoteTime > localTime + 1000) { if (onRemoteState) onRemoteState(remote); return 'pulled'; }
      if (localTime > remoteTime + 1000) { await pushState(localState); return 'pushed'; }
      return 'up-to-date';
    } catch (e) {
      console.warn('Firebase sync failed, staying offline:', e);
      setStatus('Working offline — sync failed (' + (e.message || e) + ')', false);
      return 'offline';
    }
  }

  window.FirebaseSync = { init: init, isReady: isReady, currentUser: currentUser, signInWithGoogle: signInWithGoogle, signOut: signOut, pushState: pushState, pullState: pullState, sync: sync };
})();
