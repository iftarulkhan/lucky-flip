(function () {
  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyBgMkmWnlMSz2A07sqk36RXu6ZeT1MEOHU',
    authDomain: 'lucky-flip-web.firebaseapp.com',
    projectId: 'lucky-flip-web',
    storageBucket: 'lucky-flip-web.firebasestorage.app',
    messagingSenderId: '21979141813',
    appId: '1:21979141813:web:52e0221a97ec5bb516d0fc',
    measurementId: 'G-B05E9LD70D'
  };

  const USERS_KEY = 'users';
  const CURRENT_USER_KEY = 'currentUser';
  const LEGACY_USERS_KEY = 'zyrowin_users';
  const LEGACY_CURRENT_KEY = 'zyrowin_auth_user';
  const STATE_KEY = 'zyrowin_state';

  const PUBLIC_PAGES = new Set([
    'login.html',
    'signup.html',
    'otp.html',
    'privacy.html',
    'terms.html',
    'support.html',
    'admin.html'
  ]);

  const API_HOSTS = [
    'https://lucky-flip-backend.onrender.com',
    'http://localhost:3000',
    'http://127.0.0.1:3000'
  ];

  const ZYRO_JWT_KEY = 'zyrowin_access_token';

  function detectApiBase() {
    if (typeof window === 'undefined') return 'https://lucky-flip-backend.onrender.com';
    const h = window.location.hostname;
    if (h === 'localhost' || h === '127.0.0.1') {
      return `${window.location.protocol}//${h}:3000`;
    }
    return 'https://lucky-flip-backend.onrender.com';
  }

  window.ZYRO_API_BASE = detectApiBase();

  const DEFAULTS = {
    username: '',
    vipLevel: 1,
    winStreak: 0,
    totalWins: 0,
    totalLosses: 0,
    gamesPlayed: 0,
    soundEnabled: true,
    vibrateEnabled: true,
    favorites: [],
    currentJackpot: 100000,
    dailyLastClaim: 0,
    lastBonusClaim: 0,
    phone: '',
    mobile: '',
    totalEarned: 0,
    vipProgress: 0,
    bonusReceived: false,
    transactions: []
  };

  const storageProto = Storage.prototype;
  const originalGetItem = storageProto.getItem;
  const originalSetItem = storageProto.setItem;
  const originalRemoveItem = storageProto.removeItem;

  function readJSON(key, fallback) {
    try {
      const raw = originalGetItem.call(localStorage, key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    originalSetItem.call(localStorage, key, JSON.stringify(value));
  }

  function sanitizeUserName(nameOrEmail) {
    const src = String(nameOrEmail || 'PLAYER').trim();
    const name = src.includes('@') ? src.split('@')[0] : src;
    return name.replace(/[._-]+/g, ' ').trim().slice(0, 24) || 'PLAYER';
  }

  function normalizeUser(user) {
    const safeUser = user || {};
    const rawName = safeUser.name || safeUser.displayName || safeUser.username || safeUser.email || 'PLAYER';
    const name = sanitizeUserName(rawName);
    const email = String(safeUser.email || '').trim().toLowerCase();

    return {
      ...DEFAULTS,
      ...safeUser,
      uid: safeUser.uid || safeUser.id || '',
      email,
      name,
      username: String(safeUser.username || name).toUpperCase(),
      phone: safeUser.phone || email || '',
      mobile: safeUser.mobile || safeUser.phone || email || ''
    };
  }

  function ensureUsersMigrated() {
    const existing = readJSON(USERS_KEY, null);
    if (Array.isArray(existing)) return existing.map(normalizeUser);

    const legacyUsers = readJSON(LEGACY_USERS_KEY, []);
    const normalized = Array.isArray(legacyUsers) ? legacyUsers.map(normalizeUser) : [];
    if (normalized.length) writeJSON(USERS_KEY, normalized);
    return normalized;
  }

  function getUsers() {
    return ensureUsersMigrated();
  }

  function saveUsers(users) {
    const normalized = (users || []).map(normalizeUser);
    writeJSON(USERS_KEY, normalized);
    writeJSON(LEGACY_USERS_KEY, normalized);
    return normalized;
  }

  let firebaseReadyResolve;
  let firebaseReadyReject;
  let authReadyResolve;
  let authReadyReject;
  const firebaseReady = new Promise((resolve, reject) => {
    firebaseReadyResolve = resolve;
    firebaseReadyReject = reject;
  });
  const authReady = new Promise((resolve, reject) => {
    authReadyResolve = resolve;
    authReadyReject = reject;
  });

  let app = null;
  let auth = null;
  let db = null;
  let googleProvider = null;
  let currentFirebaseUser = null;
  let authStateResolved = false;

  function mapFirebaseUser(user) {
    if (!user) return null;
    return normalizeUser({
      uid: user.uid,
      email: user.email || '',
      name: user.displayName || '',
      displayName: user.displayName || '',
      username: sanitizeUserName(user.displayName || user.email || user.uid),
      photoURL: user.photoURL || ''
    });
  }

  function persistSessionUser(userLike) {
    if (!userLike) return;
    const normalized = normalizeUser(userLike);
    const currentState = readJSON(STATE_KEY, {});

    const identityFields = {
      uid: normalized.uid,
      email: normalized.email,
      name: normalized.name,
      username: normalized.username || currentState.username || normalized.name.toUpperCase(),
      phone: normalized.phone || currentState.phone || '',
      mobile: normalized.mobile || currentState.mobile || ''
    };
    if (normalized.photoURL) identityFields.photoURL = normalized.photoURL;

    const mergedState = {
      ...DEFAULTS,
      ...currentState,
      ...identityFields
    };

    originalSetItem.call(localStorage, CURRENT_USER_KEY, normalized.uid || normalized.email || normalized.phone || 'firebase-user');
    originalSetItem.call(localStorage, LEGACY_CURRENT_KEY, normalized.uid || normalized.email || normalized.phone || 'firebase-user');
    originalSetItem.call(localStorage, STATE_KEY, JSON.stringify(mergedState));
  }

  function clearSessionUser() {
    originalRemoveItem.call(localStorage, CURRENT_USER_KEY);
    originalRemoveItem.call(localStorage, LEGACY_CURRENT_KEY);
    originalRemoveItem.call(localStorage, STATE_KEY);
    originalRemoveItem.call(localStorage, ZYRO_JWT_KEY);
  }

  function getCurrentUserPhone() {
    const authUser = mapFirebaseUser(currentFirebaseUser);
    if (authUser) return authUser.uid || authUser.email || authUser.phone || '';
    return originalGetItem.call(localStorage, CURRENT_USER_KEY) || originalGetItem.call(localStorage, LEGACY_CURRENT_KEY) || '';
  }

  function getCachedCurrentUser() {
    const authUser = mapFirebaseUser(currentFirebaseUser);
    if (authUser) return authUser;

    const stateUser = readJSON(STATE_KEY, null);
    if (stateUser) return normalizeUser(stateUser);

    return null;
  }

  function getCurrentUser() {
    return getCachedCurrentUser();
  }

  function setCurrentUser(_ignored) {}

  function clearCurrentUser() {
    clearSessionUser();
  }

  function stateFromUser(user, baseState) {
    const normalized = normalizeUser(user || getCachedCurrentUser());
    const base = baseState || {};
    return {
      ...DEFAULTS,
      ...base,
      uid: normalized.uid,
      email: normalized.email,
      name: normalized.name,
      username: normalized.username || base.username || normalized.name.toUpperCase(),
      phone: normalized.phone || base.phone || '',
      mobile: normalized.mobile || base.mobile || normalized.phone || '',
      ...(normalized.photoURL ? { photoURL: normalized.photoURL } : {})
    };
  }

  function hydrateState(state, redirectPath) {
    const user = requireCurrentUser(redirectPath);
    if (!user) return null;
    Object.assign(state, stateFromUser(user, state));
    writeJSON(STATE_KEY, state);
    return user;
  }

  function persistState(state) {
    const user = getCachedCurrentUser();

    const nextState = {
      ...DEFAULTS,
      ...state,
      ...(user ? {
        uid: user.uid,
        email: user.email,
        username: user.username || user.name.toUpperCase(),
        phone: user.phone,
        mobile: user.mobile || user.phone
      } : {})
    };

    originalSetItem.call(localStorage, STATE_KEY, JSON.stringify(nextState));
    return nextState;
  }

  function shouldAttachToken(url) {
    if (!url) return false;
    if (/firebase|googleapis|gstatic/i.test(url)) return false;

    const isApiHost = API_HOSTS.some(host => url.startsWith(host));
    const isLocalApiRoute =
      url.startsWith('/balance') ||
      url.startsWith('/get-balance') ||
      url.startsWith('/verify-payment') ||
      url.startsWith('/create-order') ||
      url.startsWith('/spin') ||
      url.startsWith('/update-balance') ||
      url.startsWith('/admin') ||
      url.startsWith('/submit-payment') ||
      url.startsWith('/payments') ||
      url.startsWith('/approve-payment') ||
      url.startsWith('/reject-payment');
    return isApiHost || isLocalApiRoute;
  }

  async function getIdToken(forceRefresh = false) {
    await authReady;
    const user = auth && auth.currentUser;
    if (!user) return '';
    try {
      return await user.getIdToken(forceRefresh);
    } catch {
      return '';
    }
  }

  async function withAuthHeaders(url, options) {
    const nextOptions = options ? { ...options } : {};
    const headers = new Headers(nextOptions.headers || {});

    if (shouldAttachToken(url)) {
      const mongoToken = originalGetItem.call(localStorage, ZYRO_JWT_KEY);
      if (mongoToken) {
        headers.set('Authorization', `Bearer ${mongoToken}`);
      } else {
        const token = await getIdToken(false);
        if (token) {
          headers.set('Authorization', `Bearer ${token}`);
        }
      }
    }

    nextOptions.headers = headers;
    return nextOptions;
  }

  async function apiRequest(url, options = {}) {
    const reqOptions = await withAuthHeaders(url, options);
    const response = await window.__luckyOriginalFetch(url, reqOptions);

    let payload = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      payload = await response.json();
    } else {
      payload = await response.text();
    }

    if (!response.ok) {
      const message = (payload && payload.error) || `Request failed (${response.status})`;
      const error = new Error(message);
      error.status = response.status;
      error.payload = payload;
      throw error;
    }

    return payload;
  }

  function requireCurrentUser(redirectPath) {
    const user = getCachedCurrentUser();
    if (!user && redirectPath) {
      window.location.href = redirectPath;
      return null;
    }
    return user;
  }

  function giveSignupBonus() {
    return { given: false, reason: 'server_managed' };
  }

  function createUser(payload) {
    const users = getUsers();
    const email = String(payload?.email || payload?.phone || '').trim().toLowerCase();
    if (users.some(user => String(user.email || user.phone).toLowerCase() === email)) {
      return { ok: false, reason: 'exists' };
    }
    const user = normalizeUser({
      ...payload,
      email,
      phone: email,
      balance: 100,
      totalEarned: 100,
      bonusReceived: true,
      transactions: ['Welcome Bonus +100']
    });
    users.push(user);
    saveUsers(users);
    return { ok: true, user };
  }

  function updateCurrentUser(patch) {
    const user = getCachedCurrentUser();
    if (!user) return null;
    const next = normalizeUser({ ...user, ...patch, uid: user.uid, email: user.email });
    persistSessionUser(next);
    return next;
  }

  async function logout(redirectPath) {
    try {
      await authReady;
      if (auth) await auth.signOut();
    } catch {}

    clearSessionUser();
    window.location.href = redirectPath || 'login.html';
  }

  async function loginWithEmail(email, password) {
    await authReady;
    const credential = await auth.signInWithEmailAndPassword(email, password);
    return credential.user;
  }

  async function signUpWithEmail(email, password, profileName) {
    await authReady;
    const credential = await auth.createUserWithEmailAndPassword(email, password);
    if (profileName && credential.user) {
      await credential.user.updateProfile({ displayName: profileName });
    }
    return credential.user;
  }

  async function loginWithGoogle() {
    await authReady;
    const credential = await auth.signInWithPopup(googleProvider);
    return credential.user;
  }

  function currentPageName() {
    const parts = window.location.pathname.split('/').filter(Boolean);
    return (parts[parts.length - 1] || 'index.html').toLowerCase();
  }

  function redirectByAuthState(user) {
    const page = currentPageName();
    const isPublic = PUBLIC_PAGES.has(page);
    const hasMongoSession = !!originalGetItem.call(localStorage, ZYRO_JWT_KEY);
    const loggedIn = !!user || hasMongoSession;

    if (!loggedIn && !isPublic) {
      window.location.replace('login.html');
      return;
    }

    if (loggedIn && (page === 'login.html' || page === 'signup.html' || page === 'otp.html')) {
      window.location.replace('index.html');
    }
  }

  function injectFetchInterceptor() {
    if (window.__luckyFetchPatched) return;

    window.__luckyOriginalFetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const nextOptions = await withAuthHeaders(url, init || {});
      return window.__luckyOriginalFetch(input, nextOptions);
    };

    window.__luckyFetchPatched = true;
  }

  function loadScript(url) {
    return new Promise((resolve, reject) => {
      const existing = Array.from(document.scripts).find(script => script.src === url);
      if (existing) {
        if (existing.dataset.loaded === '1') {
          resolve();
          return;
        }
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error(`Failed to load ${url}`)), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = url;
      script.async = true;
      script.defer = true;
      script.crossOrigin = 'anonymous';
      script.onload = () => {
        script.dataset.loaded = '1';
        resolve();
      };
      script.onerror = () => reject(new Error(`Failed to load ${url}`));
      document.head.appendChild(script);
    });
  }

  /** Read-only: never write balance from the client (server credits via /verify-payment). */
  async function ensureFirestoreUserDoc(user) {
    if (!db || !user || !user.uid) return;
    try {
      const path = `users/${user.uid}`;
      const snap = await db.collection('users').doc(user.uid).get();
      console.log('[auth] Firestore user doc (read-only)', {
        uid: user.uid,
        firestorePath: path,
        exists: snap.exists,
        balance: snap.exists ? snap.data().balance : undefined
      });
    } catch (e) {
      console.warn('ensureFirestoreUserDoc:', e);
    }
  }

  async function initFirebase() {
    try {
      await loadScript('https://www.gstatic.com/firebasejs/10.12.5/firebase-app-compat.js');
      await loadScript('https://www.gstatic.com/firebasejs/10.12.5/firebase-auth-compat.js');
      await loadScript('https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore-compat.js');

      if (!window.firebase) {
        throw new Error('Firebase SDK not available');
      }

      app = window.firebase.apps.length ? window.firebase.app() : window.firebase.initializeApp(FIREBASE_CONFIG);
      auth = window.firebase.auth(app);
      await auth.setPersistence(window.firebase.auth.Auth.Persistence.LOCAL);
      
      db = window.firebase.firestore(app);
      googleProvider = new window.firebase.auth.GoogleAuthProvider();
      googleProvider.setCustomParameters({ prompt: 'select_account' });

      injectFetchInterceptor();

      auth.onAuthStateChanged((user) => {
        currentFirebaseUser = user || null;
        authStateResolved = true;

        if (user) {
          persistSessionUser(mapFirebaseUser(user));
          ensureFirestoreUserDoc(user).catch(() => {});
        } else if (!originalGetItem.call(localStorage, ZYRO_JWT_KEY)) {
          clearSessionUser();
        }

        redirectByAuthState(user);
        authReadyResolve(user || null);
      }, (error) => {
        authStateResolved = true;
        authReadyReject(error);
      });

      firebaseReadyResolve();
    } catch (error) {
      firebaseReadyReject(error);
      authReadyReject(error);
      console.error('Firebase init failed:', error);
    }
  }

  storageProto.getItem = function (key) {
    if (this === localStorage && key === STATE_KEY) {
      const state = readJSON(STATE_KEY, null);
      if (state) return JSON.stringify(state);

      const user = getCachedCurrentUser();
      if (user) {
        return JSON.stringify(stateFromUser(user, {}));
      }
      return null;
    }
    return originalGetItem.call(this, key);
  };

  storageProto.setItem = function (key, value) {
    if (this === localStorage && key === STATE_KEY) {
      let parsed = {};
      try {
        parsed = typeof value === 'string' ? JSON.parse(value) : (value || {});
      } catch {
        parsed = {};
      }
      persistState(parsed);
      return undefined;
    }
    return originalSetItem.call(this, key, value);
  };

  function setMongoAccessToken(token) {
    if (token) {
      originalSetItem.call(localStorage, ZYRO_JWT_KEY, token);
    } else {
      originalRemoveItem.call(localStorage, ZYRO_JWT_KEY);
    }
  }

  function getMongoAccessToken() {
    return originalGetItem.call(localStorage, ZYRO_JWT_KEY) || '';
  }

  async function refreshBalanceFromServer() {
    if (typeof window.loadBalance === 'function') {
      const bal = await window.loadBalance();
      return Number.isFinite(bal) ? bal : NaN;
    }
    const base = window.ZYRO_API_BASE || API_HOSTS[0];
    const payload = await apiRequest(`${base}/get-balance`);
    const bal = Number(payload && payload.balance);
    if (Number.isFinite(bal) && bal >= 0 && typeof window.setWalletBalance === 'function') {
      window.setWalletBalance(bal);
    }
    return Number.isFinite(bal) ? bal : NaN;
  }

  window.LuckyAuth = {
    DEFAULTS,
    normalizeUser,
    getUsers,
    saveUsers,
    getCurrentUserPhone,
    setCurrentUser,
    clearCurrentUser,
    getCurrentUser,
    requireCurrentUser,
    createUser,
    updateCurrentUser,
    stateFromUser,
    hydrateState,
    persistState,
    logout,
    apiRequest,
    getIdToken,
    loginWithEmail,
    signUpWithEmail,
    loginWithGoogle,
    giveSignupBonus,
    setMongoAccessToken,
    getMongoAccessToken,
    refreshBalanceFromServer,
    ZYRO_JWT_KEY,
    ready: () => authReady,
    firebaseReady: () => firebaseReady,
    authStateResolved: () => authStateResolved,
    getFirebaseAuth: () => auth,
    getFirebaseUser: () => currentFirebaseUser,
    getFirestore: () => db
  };

  window.apiRequest = apiRequest;

  initFirebase();
})();
