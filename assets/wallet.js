/**
 * wallet.js — Global Wallet System for Zyrowin
 * 
 * SINGLE SOURCE OF TRUTH
 * Uses ONLY the key: "zyrowin_wallet"
 * 
 * Public API (available on window):
 *   getWallet()                            → { balance: number }
 *   loadWallet()                           → refreshes all .walletBalance elements from storage
 *   applyGameBalanceChange({game,type,amount}) → POST /update-balance (Firestore source of truth)
 *   gameBet(game, amount) / gameWin(game, amount) → shortcuts for loss / win
 *   updateWallet(delta, reason)            → async; calls /update-balance (reason = game id)
 *   setWalletBalance(amount)               → UI cache only after server sync (not for game math)
 *   walletSync(balance)                    → broadcasts balance change to .walletBalance elements
 *   startFirestoreBalanceSync(userId)      → start realtime Firestore balance listener
 *   stopFirestoreBalanceSync()             → stop realtime Firestore balance listener
 * 
 * Elements with class "walletBalance" are automatically kept in sync across:
 *   - Same page (via walletSync / custom event)
 *   - Other open tabs (via storage event)
 *   - Firestore updates (via realtime listener — admin approvals sync instantly)
 */
(function () {
  'use strict';

  // SINGLE KEY - ONLY use this key for wallet storage
  var WALLET_KEY = 'zyrowin_wallet';

  // Realtime Firestore listener state
  var _firestoreUnsub = null;

  // ─── Internal helpers ─────────────────────────────────────────────────────

  function readWallet() {
    try {
      var raw = localStorage.getItem(WALLET_KEY);
      if (raw) {
        var data = JSON.parse(raw);
        return { balance: Number(data.balance) || 0 };
      }
      // Initialize ONLY if null - DO NOT reset existing balance
      return null;
    } catch (e) {
      return null;
    }
  }

  function writeWallet(balance) {
    try {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ balance: balance }));
    } catch (e) {}
  }

  /** Keep legacy zyrowin_state JSON in sync when Firestore pushes a new balance (avoids stale 0 on next load). */
  function patchZyrowinStateBalance(balance) {
    try {
      var key = 'zyrowin_state';
      var raw = localStorage.getItem(key);
      if (!raw) return;
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return;
      var next = Math.floor(Number(balance) || 0);
      if (Math.floor(Number(o.balance) || 0) === next) return;
      o.balance = next;
      localStorage.setItem(key, JSON.stringify(o));
    } catch (e) {}
  }

  /**
   * Pull balance from the wallet (Firestore-backed local cache) into game state objects.
   * Call before persisting zyrowin_state so JSON never saves a stale 0 over real balance.
   */
  function syncStateBalanceFromWallet(state) {
    if (!state || typeof state !== 'object') return;
    var data = readWallet();
    if (data && typeof data.balance === 'number') {
      state.balance = data.balance;
    }
  }

  /**
   * Render current balance into every element that has class "walletBalance".
   * Animates the parent pill with bal-up / bal-down if the value changed.
   */
  function renderBalance(amount) {
    var val = Math.floor(Number(amount) || 0);
    var formatted = '\u20b9' + val.toLocaleString('en-IN'); // ₹

    var elements = document.querySelectorAll('.walletBalance');
    for (var i = 0; i < elements.length; i++) {
      var el = elements[i];
      var prev = parseInt(el.dataset.walletPrev || val, 10);

      el.textContent = formatted;
      el.dataset.walletPrev = val;

      if (val !== prev) {
        var pill = (
          el.closest && (
            el.closest('#balance-pill') ||
            el.closest('.balance-pill-fixed') ||
            el.closest('.wallet-pill')
          )
        ) || el.parentElement;

        if (pill) {
          var cls = val > prev ? 'bal-up' : 'bal-down';
          pill.classList.remove('bal-up', 'bal-down');
          void pill.offsetWidth; // force reflow for animation restart
          pill.classList.add(cls);
          (function (p, c) {
            setTimeout(function () { p.classList.remove(c); }, 600);
          })(pill, cls);
        }
      }
    }
  }

  // ─── Firestore balance sync ───────────────────────────────────────────────

  /**
   * Start listening to Firestore user document for balance changes.
   * Called automatically when auth is ready and userId is available.
   * This ensures ALL pages (not just wallet.html) sync instantly when
   * admin approves a payment.
   */
  function startFirestoreBalanceSync(userId) {
    // Stop any existing listener first
    if (_firestoreUnsub) {
      _firestoreUnsub();
      _firestoreUnsub = null;
    }
    if (!userId) return;

    try {
      var db = window.LuckyAuth && typeof window.LuckyAuth.getFirestore === 'function'
        ? window.LuckyAuth.getFirestore()
        : null;
      if (!db) return;

      // users/{userId} — read-only from client; server is sole balance writer.
      var userRef = db.collection('users').doc(userId);

      function applyRemoteBalance(data, source) {
        if (!data) return;
        var raw = data.balance;
        if (raw === undefined || raw === null) return;
        var remoteBalance = Math.max(0, Math.floor(Number(raw)));
        if (!Number.isFinite(remoteBalance)) return;
        console.log('[wallet] Firestore read users/' + userId + ' (' + source + '):', raw);
        patchZyrowinStateBalance(remoteBalance);

        var stored = readWallet();
        var localBalance = stored ? stored.balance : 0;

        if (remoteBalance !== localBalance) {
          writeWallet(remoteBalance);
          renderBalance(remoteBalance);
          try {
            window.dispatchEvent(
              new CustomEvent('zyrowin:wallet', { detail: { balance: remoteBalance, source: 'firestore' } })
            );
            document.dispatchEvent(
              new CustomEvent('zyrowin:balanceFromDb', { detail: { balance: remoteBalance } })
            );
          } catch (e) {}
        }
      }

      userRef.get().then(function (snap) {
        if (snap.exists) applyRemoteBalance(snap.data(), 'getDoc');
      }).catch(function () {});

      _firestoreUnsub = userRef.onSnapshot(function (doc) {
        if (!doc.exists) return;
        applyRemoteBalance(doc.data(), 'onSnapshot');
      }, function (err) {
        console.warn('Firestore balance sync error:', err && err.message ? err.message : err);
      });
    } catch (e) {
      console.warn('Firestore balance sync setup failed:', e && e.message ? e.message : e);
    }
  }

  /** Stop the realtime Firestore balance listener, if active. */
  function stopFirestoreBalanceSync() {
    if (_firestoreUnsub) {
      _firestoreUnsub();
      _firestoreUnsub = null;
    }
  }

  /** Start balance sync automatically when auth is ready. */
  function startAutoBalanceSync() {
    if (!window.LuckyAuth || typeof window.LuckyAuth.ready !== 'function') return;

    window.LuckyAuth.ready().then(function () {
      var authUser = window.LuckyAuth.getFirebaseUser
        ? window.LuckyAuth.getFirebaseUser()
        : null;
      var uid = (authUser && authUser.uid) || '';
      if (!uid && window.LuckyAuth.getCurrentUser) {
        var cu = window.LuckyAuth.getCurrentUser();
        if (cu && cu.uid) uid = cu.uid;
      }
      if (uid) {
        startFirestoreBalanceSync(uid);
        loadBalance();
      }
    }).catch(function () {});

    // Also listen for auth state changes
    try {
      if (window.firebase && window.firebase.auth) {
        window.firebase.auth().onAuthStateChanged(function (user) {
          if (user && user.uid) {
            startFirestoreBalanceSync(user.uid);
            if (typeof loadBalance === 'function') {
                loadBalance();
            }
          }
        });
      }
    } catch (e) {}
  }

  // ─── Public API ───────────────────────────────────────────────────────────

  /**
   * Last cached balance (written only by loadBalance or Firestore listener).
   * @returns {{ balance: number }}
   */
  function getWallet() {
    var data = readWallet();
    return { balance: data ? data.balance : 0 };
  }

  /**
   * Fetch balance only from the server (Firestore-backed /get-balance).
   * Never trusts localStorage or page state for the authoritative value.
   */
  async function loadBalance() {
    try {
      if (!window.firebase || !window.firebase.auth().currentUser) {
        console.warn('[wallet] loadBalance skipped — no Firebase user');
        return null;
      }
      var user = window.firebase.auth().currentUser;
      var token = await user.getIdToken(true);
      var base = window.ZYRO_API_BASE || 'http://localhost:3000';
      var res = await fetch(base + '/get-balance', {
        headers: {
          Authorization: 'Bearer ' + token
        }
      });
      var data = await res.json();
      if (!res.ok) {
        console.error('[wallet] /get-balance error', res.status, data);
        return null;
      }

      console.log('[wallet] /get-balance', {
        clientUid: user.uid,
        serverUid: data.uid,
        firestorePath: data.firestorePath,
        balance: data.balance
      });

      if (data.uid && data.uid !== user.uid) {
        console.error('[wallet] UID mismatch — client', user.uid, 'server', data.uid);
        return null;
      }

      if (typeof data.balance !== 'number' || !Number.isFinite(data.balance)) {
        console.error('[wallet] Invalid balance from server', data);
        return null;
      }

      var bal = Math.floor(data.balance);
      writeWallet(bal);
      renderBalance(bal);
      patchZyrowinStateBalance(bal);
      return bal;
    } catch (e) {
      console.error('[wallet] Failed to load balance from /get-balance', e);
      return null;
    }
  }
  
  // Maintain backward compatibility for loadWallet
  function loadWallet() {
    loadBalance();
  }

  /**
   * Initialize wallet with a starting balance.
   * ONLY call this for NEW users who have no wallet data.
   * @param {number} amount - starting balance
   */
  function initWallet(amount) {
    var data = readWallet();
    // Only initialize if no wallet exists
    if (data === null) {
      var balance = Math.max(0, Number(amount) || 0);
      writeWallet(balance);
      renderBalance(balance);
      return balance;
    }
    // Wallet exists - just render current balance
    renderBalance(data.balance);
    return data.balance;
  }

  function applyBalanceToUI(balance) {
    var bal = Math.floor(Number(balance) || 0);
    writeWallet(bal);
    renderBalance(bal);
    patchZyrowinStateBalance(bal);
    try {
      window.dispatchEvent(
        new CustomEvent('zyrowin:wallet', { detail: { balance: bal } })
      );
    } catch (e) {}
    return bal;
  }

  /**
   * Persist game win/loss via POST /update-balance (Firestore).
   * @param {{ game: string, type: 'win'|'loss', amount: number }} opts
   * @returns {Promise<object|null>}
   */
  async function applyGameBalanceChange(opts) {
    var game = String((opts && opts.game) || 'unknown').trim() || 'unknown';
    var type = String((opts && opts.type) || '').toLowerCase();
    var amount = Math.abs(Number(opts && opts.amount) || 0);

    if (!amount || (type !== 'win' && type !== 'loss')) {
      console.error('[wallet] applyGameBalanceChange: invalid', opts);
      return null;
    }

    try {
      if (!window.firebase || !window.firebase.auth().currentUser) {
        console.error('[wallet] applyGameBalanceChange: not signed in');
        return null;
      }
      var user = window.firebase.auth().currentUser;
      var token = await user.getIdToken(true);
      var base = window.ZYRO_API_BASE || 'http://localhost:3000';
      var url = base + '/update-balance';
      var body = {
        uid: user.uid,
        amount: amount,
        type: type,
        game: game
      };
      console.log('[wallet] POST /update-balance', {
        url: url,
        body: body,
        uid: user.uid,
        tokenPreview: token ? token.slice(0, 12) + '…' : null
      });
      var res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify(body)
      });
      var data = {};
      try {
        data = await res.json();
      } catch (parseErr) {
        data = { error: 'Invalid JSON response from server' };
      }
      if (!res.ok || !data.success) {
        var errMsg = data.error || data.message || ('HTTP ' + res.status);
        window.__lastBalanceApiError = errMsg;
        console.error('[wallet] /update-balance failed', res.status, data);
        return null;
      }
      window.__lastBalanceApiError = null;

      if (data.uid && data.uid !== user.uid) {
        console.error('[wallet] UID mismatch on /update-balance', user.uid, data.uid);
        return null;
      }

      console.log('[wallet] /update-balance', {
        game: game,
        type: type,
        amount: amount,
        firestorePath: data.firestorePath,
        balanceBefore: data.balanceBefore,
        balanceAfter: data.balanceAfter
      });

      applyBalanceToUI(data.balanceAfter);
      return data;
    } catch (e) {
      var errMsg = e && e.message ? e.message : String(e);
      window.__lastBalanceApiError = errMsg;
      console.error('[wallet] applyGameBalanceChange error', e);
      return null;
    }
  }

  function gameBet(game, amount) {
    return applyGameBalanceChange({ game: game, type: 'loss', amount: amount });
  }

  function gameWin(game, amount) {
    return applyGameBalanceChange({ game: game, type: 'win', amount: amount });
  }

  /** Sync a game page state object from the wallet cache. */
  function syncGameStateBalance(state) {
    if (!state || typeof state !== 'object') return;
    var data = readWallet();
    if (data && typeof data.balance === 'number') {
      state.balance = data.balance;
    }
  }

  /**
   * Broadcast a balance value to all .walletBalance elements on this page
   * and fire the zyrowin:wallet custom event.
   * @param {number} balance
   */
  function walletSync(balance) {
    var bal = Number(balance) || 0;
    var stored = readWallet();
    if (bal === 0 && stored && stored.balance > 0) {
      console.warn('[ZyroWin wallet] Blocked walletSync(0) — would overwrite balance', stored.balance, '(sync game state from wallet with syncStateBalanceFromWallet before save)');
      renderBalance(stored.balance);
      return stored.balance;
    }
    writeWallet(bal);
    renderBalance(bal);
    try {
      window.dispatchEvent(
        new CustomEvent('zyrowin:wallet', { detail: { balance: bal } })
      );
    } catch (e) {}
  }

  /**
   * Game balance change via server (reason = game id).
   * @returns {Promise<number|null>} new balance after server update
   */
  async function updateWallet(delta, reason) {
    var game = String(reason || 'unknown').trim() || 'unknown';
    var amount = Math.abs(Number(delta) || 0);
    if (!amount) return getWallet().balance;
    var type = Number(delta) >= 0 ? 'win' : 'loss';
    var result = await applyGameBalanceChange({ game: game, type: type, amount: amount });
    return result ? Math.floor(result.balanceAfter) : null;
  }

  /**
   * Update UI/cache from a server-authoritative balance (e.g. after /get-balance).
   * Do NOT use for game bet/win math — use applyGameBalanceChange.
   */
  function setWalletBalance(amount) {
    return applyBalanceToUI(amount);
  }

  // ─── Cross-tab sync (storage event fires on OTHER tabs) ───────────────────
  window.addEventListener('storage', function (e) {
    if (e.key === WALLET_KEY && e.newValue) {
      try {
        var data = JSON.parse(e.newValue);
        if (typeof data.balance === 'number') {
          renderBalance(data.balance);
        }
      } catch (err) {}
    }
  });

  // ─── Same-page broadcast via custom event ─────────────────────────────────
  window.addEventListener('zyrowin:wallet', function (e) {
    if (e && e.detail && typeof e.detail.balance === 'number') {
      renderBalance(e.detail.balance);
    }
  });

  // ─── Expose globals ───────────────────────────────────────────────────────
  window.getWallet                 = getWallet;
  window.loadWallet                = loadWallet;
  window.loadBalance               = loadBalance;
  window.initWallet                = initWallet;
  window.applyGameBalanceChange    = applyGameBalanceChange;
  window.gameBet                   = gameBet;
  window.gameWin                   = gameWin;
  window.syncGameStateBalance      = syncGameStateBalance;
  window.updateWallet              = updateWallet;
  window.setWalletBalance          = setWalletBalance;
  window.walletSync                = walletSync;
  window.startFirestoreBalanceSync = startFirestoreBalanceSync;
  window.stopFirestoreBalanceSync  = stopFirestoreBalanceSync;
  window.syncStateBalanceFromWallet = syncStateBalanceFromWallet;

  // ─── Auto-initialize when DOM is ready ────────────────────────────────────
  // Start automatic Firestore balance sync on ALL pages so admin approvals
  // update the wallet instantly regardless of which page the user is on.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startAutoBalanceSync);
  } else {
    startAutoBalanceSync();
  }

})();