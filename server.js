require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const Razorpay = require('razorpay');
const crypto = require('crypto');

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_SECRET_KEY
});

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || 'change-me-admin-key';
const ADMIN_UIDS = new Set(
  String(process.env.ADMIN_UIDS || '')
    .split(',')
    .map(uid => uid.trim())
    .filter(Boolean)
);
const DB_FILE = path.join(__dirname, 'db.json');

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.disable('x-powered-by');

let firebaseAdmin = null;
let firebaseAuth = null;
let firestore = null;

try {
  firebaseAdmin = require('firebase-admin');
  if (!firebaseAdmin.apps.length) {
    const serviceKeyPath = path.join(__dirname, 'serviceAccountKey.json');
    if (fs.existsSync(serviceKeyPath)) {
      const serviceAccount = require(serviceKeyPath);
      firebaseAdmin.initializeApp({
        credential: firebaseAdmin.credential.cert(serviceAccount)
      });
      console.log('Firebase Admin initialized with serviceAccountKey.json');
    } else if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
      firebaseAdmin.initializeApp({
        credential: firebaseAdmin.credential.cert(serviceAccount)
      });
    } else {
      firebaseAdmin.initializeApp({
        credential: firebaseAdmin.credential.applicationDefault()
      });
    }
  }

  firebaseAuth = firebaseAdmin.auth();
  firestore = firebaseAdmin.firestore();
  console.log('Firebase Admin initialized');
} catch (error) {
  console.warn('Firebase Admin not initialized. Falling back to local JSON database.', error.message);
}

const store = {
  user: {
    id: 'demo-user',
    balance: 1000
  },
  gameSettings: {
    winRate: 35,
    jackpotEnabled: true,
    minWinMultiplier: 1.5,
    maxWinMultiplier: 5,
    jackpotChance: 1,
    freeSpinEnabled: true,
    freeSpinTrigger: 3,
    freeSpinCount: 10,
    maxMultiplier: 1000,
    profitMargin: 0 // percent, 0 = no margin, 10 = 10% profit for house
  }
};

function createLocalDb() {
  return {
    users: {},
    payments: {}
  };
}

function readLocalDb() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      const initialDb = createLocalDb();
      fs.writeFileSync(DB_FILE, JSON.stringify(initialDb, null, 2), 'utf8');
      return initialDb;
    }

    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = raw ? JSON.parse(raw) : createLocalDb();
    const legacyPayments = parsed.paymentSubmissions && typeof parsed.paymentSubmissions === 'object'
      ? parsed.paymentSubmissions
      : {};
    const payments = parsed.payments && typeof parsed.payments === 'object'
      ? parsed.payments
      : legacyPayments;
    return {
      users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
      payments
    };
  } catch (_error) {
    return createLocalDb();
  }
}

function writeLocalDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

function roundMoney(value) {
  return Number(Number(value).toFixed(2));
}

function normalizeAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return roundMoney(amount);
}

/** Firestore document path for a user's wallet (collection + doc id). */
function userFirestorePath(uid) {
  return `users/${uid}`;
}

/** Structured balance logs — compare [PAYMENT_SUCCESS] vs [GET_BALANCE] uid + firestorePath. */
function logBalanceEvent(tag, fields) {
  console.log(`[${tag}]`, JSON.stringify(fields));
}

/**
 * Parse deposit amount from Razorpay verify body.
 * Client sends paise (e.g. 60000 for ₹600); amounts under 100 are treated as rupees.
 */
function parseDepositRupees(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n >= 100) {
    return roundMoney(n / 100);
  }
  return normalizeAmount(n);
}

/**
 * Credit user balance in Firestore (read–calculate–write), verify persistence, log path.
 */
async function creditUserBalanceInFirestore(userId, amountRupees, logContext = '') {
  const docPath = userFirestorePath(userId);
  const userRef = firestore.collection('users').doc(userId);
  const label = logContext || 'creditUserBalance';

  const result = await firestore.runTransaction(async tx => {
    const userSnap = await tx.get(userRef);
    const previousBalance = userSnap.exists
      ? roundMoney(Number(userSnap.data().balance) || 0)
      : 0;
    const updatedBalance = roundMoney(previousBalance + amountRupees);
    const approvedAt = nowIso();

    if (userSnap.exists) {
      tx.update(userRef, {
        balance: updatedBalance,
        updatedAt: approvedAt
      });
    } else {
      tx.set(userRef, {
        uid: userId,
        balance: updatedBalance,
        createdAt: approvedAt,
        updatedAt: approvedAt
      });
    }

    return { previousBalance, updatedBalance, approvedAt };
  });

  const verifySnap = await userRef.get();
  const storedBalance = verifySnap.exists
    ? roundMoney(Number(verifySnap.data().balance) || 0)
    : null;

  if (storedBalance === null || storedBalance !== result.updatedBalance) {
    console.error(`[${label}] Firestore verify failed`, {
      uid: userId,
      firestorePath: docPath,
      expectedBalance: result.updatedBalance,
      storedBalance
    });
    throw makeHttpError(500, 'Balance was not persisted to Firestore');
  }

  logBalanceEvent('PAYMENT_SUCCESS', {
    uid: userId,
    firestorePath: docPath,
    oldBalance: result.previousBalance,
    newBalance: result.updatedBalance,
    amountCredited: amountRupees,
    source: label
  });

  return { ...result, firestorePath: docPath, storedBalance };
}

/**
 * Apply a game win or loss to Firestore balance and record walletTransactions.
 */
async function adjustGameBalanceInFirestore(userId, { amount, type, game }) {
  const amt = normalizeAmount(amount);
  if (!amt) {
    throw makeHttpError(400, 'amount must be a positive number');
  }
  const normalizedType = String(type || '').toLowerCase();
  if (normalizedType !== 'win' && normalizedType !== 'loss') {
    throw makeHttpError(400, 'type must be "win" or "loss"');
  }
  const gameName = String(game || 'unknown').trim() || 'unknown';
  const docPath = userFirestorePath(userId);
  const userRef = firestore.collection('users').doc(userId);

  const result = await firestore.runTransaction(async tx => {
    const userSnap = await tx.get(userRef);
    const balanceBefore = userSnap.exists
      ? roundMoney(Number(userSnap.data().balance) || 0)
      : 0;

    let balanceAfter;
    if (normalizedType === 'loss') {
      if (balanceBefore < amt) {
        throw makeHttpError(400, 'Insufficient balance');
      }
      balanceAfter = roundMoney(balanceBefore - amt);
    } else {
      balanceAfter = roundMoney(balanceBefore + amt);
    }

    const timestamp = nowIso();
    if (userSnap.exists) {
      tx.update(userRef, { balance: balanceAfter, updatedAt: timestamp });
    } else {
      tx.set(userRef, {
        uid: userId,
        balance: balanceAfter,
        createdAt: timestamp,
        updatedAt: timestamp
      });
    }

    const walletTxRef = firestore.collection('walletTransactions').doc();
    tx.set(walletTxRef, {
      uid: userId,
      userId,
      game: gameName,
      type: normalizedType,
      amount: amt,
      balanceBefore,
      balanceAfter,
      timestamp
    });

    return { balanceBefore, balanceAfter, transactionId: walletTxRef.id };
  });

  logBalanceEvent('GAME_BALANCE', {
    uid: userId,
    firestorePath: docPath,
    game: gameName,
    type: normalizedType,
    amount: amt,
    balanceBefore: result.balanceBefore,
    balanceAfter: result.balanceAfter
  });

  return { ...result, firestorePath: docPath };
}

function adjustGameBalanceLocal(userId, { amount, type, game }) {
  const amt = normalizeAmount(amount);
  if (!amt) {
    throw makeHttpError(400, 'amount must be a positive number');
  }
  const normalizedType = String(type || '').toLowerCase();
  if (normalizedType !== 'win' && normalizedType !== 'loss') {
    throw makeHttpError(400, 'type must be "win" or "loss"');
  }
  const gameName = String(game || 'unknown').trim() || 'unknown';

  const db = readLocalDb();
  let user = db.users[userId];
  if (!user) {
    user = { uid: userId, balance: 0, createdAt: nowIso(), updatedAt: nowIso() };
  }

  const balanceBefore = roundMoney(Number(user.balance) || 0);
  let balanceAfter;
  if (normalizedType === 'loss') {
    if (balanceBefore < amt) {
      throw makeHttpError(400, 'Insufficient balance');
    }
    balanceAfter = roundMoney(balanceBefore - amt);
  } else {
    balanceAfter = roundMoney(balanceBefore + amt);
  }

  const timestamp = nowIso();
  user.balance = balanceAfter;
  user.updatedAt = timestamp;
  db.users[userId] = user;
  writeLocalDb(db);

  return {
    balanceBefore,
    balanceAfter,
    firestorePath: `db.json → users.${userId}`,
    game: gameName,
    type: normalizedType,
    amount: amt,
    timestamp
  };
}

function nowIso() {
  return new Date().toISOString();
}

function getBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return '';
  return header.slice(7).trim();
}

function isAdminUser(decodedToken) {
  if (!decodedToken) return false;
  if (decodedToken.admin === true) return true;
  if (decodedToken.role === 'admin') return true;
  if (Array.isArray(decodedToken.roles) && decodedToken.roles.includes('admin')) return true;
  if (ADMIN_UIDS.has(decodedToken.uid)) return true;
  return false;
}

function makeHttpError(status, message, extras = {}) {
  const error = new Error(message);
  error.status = status;
  Object.assign(error, extras);
  return error;
}

async function verifyToken(token) {
  if (!firebaseAuth) {
    throw makeHttpError(503, 'Firebase auth is not configured on server');
  }

  try {
    return await firebaseAuth.verifyIdToken(token, true);
  } catch (_error) {
    throw makeHttpError(401, 'Invalid or expired Firebase token');
  }
}

async function requireFirebaseAuth(req, res, next) {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Missing Firebase token' });
    }

    req.user = await verifyToken(token);
    return next();
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: error.message || 'Authentication failed' });
  }
}

function requireAdminUser(req, res, next) {
  if (!isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Admin access required for this action' });
  }
  return next();
}

async function getOrCreateUser(uid, profile = {}) {
  if (firestore) {
    const userRef = firestore.collection('users').doc(uid);
    const userSnap = await userRef.get();
    if (userSnap.exists) {
      return { id: userRef.id, ...userSnap.data() };
    }

    const created = {
      uid,
      name: profile.name || '',
      email: profile.email || '',
      phone: profile.phone || '',
      balance: 1000,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    await userRef.set(created, { merge: true });
    return { id: uid, ...created };
  }

  const db = readLocalDb();
  const existing = db.users[uid];
  if (existing) {
    return existing;
  }

  const created = {
    uid,
    name: profile.name || '',
    email: profile.email || '',
    phone: profile.phone || '',
    balance: 1000,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  db.users[uid] = created;
  writeLocalDb(db);
  return created;
}

async function getUserByUid(uid) {
  if (firestore) {
    const userSnap = await firestore.collection('users').doc(uid).get();
    if (!userSnap.exists) return null;
    return { id: userSnap.id, ...userSnap.data() };
  }

  const db = readLocalDb();
  return db.users[uid] || null;
}

async function findPaymentByTransactionId(transactionId) {
  if (firestore) {
    const querySnap = await firestore
      .collection('payments')
      .where('transactionId', '==', transactionId)
      .limit(1)
      .get();

    if (querySnap.empty) return null;
    const doc = querySnap.docs[0];
    return { id: doc.id, ref: doc.ref, ...doc.data() };
  }

  const db = readLocalDb();
  const allPayments = Object.values(db.payments);
  const found = allPayments.find(payment => payment.transactionId === transactionId);
  return found || null;
}

async function createPaymentSubmission(payload) {
  if (firestore) {
    const ref = firestore.collection('payments').doc(payload.id);
    await ref.set(payload, { merge: false });
    return payload;
  }

  const db = readLocalDb();
  db.payments[payload.id] = payload;
  writeLocalDb(db);
  return payload;
}

async function listPaymentsByUser(userId) {
  if (firestore) {
    const snap = await firestore
      .collection('payments')
      .where('userId', '==', userId)
      .limit(100)
      .get();

    return snap.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  }

  const db = readLocalDb();
  return Object.values(db.payments)
    .filter(payment => payment.userId === userId)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

async function listAllPayments(status) {
  if (firestore) {
    let query = firestore.collection('payments');
    if (status) {
      query = query.where('status', '==', status);
    }

    const snap = await query.limit(500).get();
    return snap.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  }

  const db = readLocalDb();
  return Object.values(db.payments)
    .filter(payment => !status || payment.status === status)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

async function approvePayment({ transactionId, userId, amount, approvedBy }) {
  const amountToCredit = normalizeAmount(amount);
  if (!amountToCredit) {
    throw makeHttpError(400, 'amount must be a positive number');
  }

  if (firestore) {
    const paymentSnap = await firestore
      .collection('payments')
      .where('transactionId', '==', transactionId)
      .limit(1)
      .get();

    if (paymentSnap.empty) {
      throw makeHttpError(404, 'Payment transaction not found');
    }

    const paymentDoc = paymentSnap.docs[0];
    const paymentRef = paymentDoc.ref;

    const result = await firestore.runTransaction(async tx => {
      const payment = await tx.get(paymentRef);
      if (!payment.exists) {
        throw makeHttpError(404, 'Payment transaction not found');
      }

      const paymentData = payment.data();
      if (paymentData.userId !== userId) {
        throw makeHttpError(400, 'userId does not match transaction owner');
      }

      if (normalizeAmount(paymentData.amount) !== amountToCredit) {
        throw makeHttpError(400, 'amount does not match stored transaction amount');
      }

      if (paymentData.status === 'approved') {
        throw makeHttpError(409, 'Payment already approved', { code: 'ALREADY_APPROVED' });
      }

      if (paymentData.status !== 'pending') {
        throw makeHttpError(409, `Cannot approve payment in '${paymentData.status}' state`);
      }

      const userRef = firestore.collection('users').doc(userId);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists) {
        throw makeHttpError(404, 'User not found');
      }

      const previousBalance = roundMoney(Number(userSnap.data().balance) || 0);
      const updatedBalance = roundMoney(previousBalance + amountToCredit);
      const approvedAt = nowIso();

      tx.set(userRef, {
        balance: updatedBalance,
        updatedAt: approvedAt
      }, { merge: true });

      tx.update(paymentRef, {
        status: 'approved',
        approvedAt,
        approvedBy,
        previousBalance,
        updatedBalance
      });

      const walletTxRef = firestore.collection('walletTransactions').doc();
      tx.set(walletTxRef, {
        userId,
        transactionId,
        paymentSubmissionId: payment.id,
        type: 'deposit_approved',
        amount: amountToCredit,
        previousBalance,
        updatedBalance,
        createdAt: approvedAt,
        createdBy: approvedBy
      });

      return { previousBalance, updatedBalance };
    });

    logBalanceEvent('PAYMENT_SUCCESS', {
      uid: userId,
      firestorePath: userFirestorePath(userId),
      oldBalance: result.previousBalance,
      newBalance: result.updatedBalance,
      source: 'approve-payment'
    });

    return { updatedBalance: result.updatedBalance };
  }

  const db = readLocalDb();
  const payment = Object.values(db.payments).find(entry => entry.transactionId === transactionId);
  if (!payment) {
    throw makeHttpError(404, 'Payment transaction not found');
  }
  if (payment.userId !== userId) {
    throw makeHttpError(400, 'userId does not match transaction owner');
  }
  if (normalizeAmount(payment.amount) !== amountToCredit) {
    throw makeHttpError(400, 'amount does not match stored transaction amount');
  }
  if (payment.status === 'approved') {
    throw makeHttpError(409, 'Payment already approved', { code: 'ALREADY_APPROVED' });
  }
  if (payment.status !== 'pending') {
    throw makeHttpError(409, `Cannot approve payment in '${payment.status}' state`);
  }

  const user = db.users[userId];
  if (!user) {
    throw makeHttpError(404, 'User not found');
  }

  const previousBalance = roundMoney(Number(user.balance) || 0);
  const updatedBalance = roundMoney(previousBalance + amountToCredit);
  const approvedAt = nowIso();

  user.balance = updatedBalance;
  user.updatedAt = approvedAt;

  payment.status = 'approved';
  payment.approvedAt = approvedAt;
  payment.approvedBy = approvedBy;
  payment.previousBalance = previousBalance;
  payment.updatedBalance = updatedBalance;

  db.users[userId] = user;
  db.payments[payment.id] = payment;
  writeLocalDb(db);

  return { updatedBalance };
}

async function rejectPayment({ transactionId, userId, rejectedBy }) {
  if (firestore) {
    const paymentSnap = await firestore
      .collection('payments')
      .where('transactionId', '==', transactionId)
      .limit(1)
      .get();

    if (paymentSnap.empty) {
      throw makeHttpError(404, 'Payment transaction not found');
    }

    const paymentRef = paymentSnap.docs[0].ref;

    await firestore.runTransaction(async tx => {
      const payment = await tx.get(paymentRef);
      if (!payment.exists) {
        throw makeHttpError(404, 'Payment transaction not found');
      }

      const paymentData = payment.data();
      if (paymentData.userId !== userId) {
        throw makeHttpError(400, 'userId does not match transaction owner');
      }
      if (paymentData.status === 'rejected') {
        throw makeHttpError(409, 'Payment already rejected', { code: 'ALREADY_REJECTED' });
      }
      if (paymentData.status !== 'pending') {
        throw makeHttpError(409, `Cannot reject payment in '${paymentData.status}' state`);
      }

      tx.update(paymentRef, {
        status: 'rejected',
        rejectedAt: nowIso(),
        rejectedBy
      });
    });

    return { status: 'rejected' };
  }

  const db = readLocalDb();
  const payment = Object.values(db.payments).find(entry => entry.transactionId === transactionId);
  if (!payment) {
    throw makeHttpError(404, 'Payment transaction not found');
  }
  if (payment.userId !== userId) {
    throw makeHttpError(400, 'userId does not match transaction owner');
  }
  if (payment.status === 'rejected') {
    throw makeHttpError(409, 'Payment already rejected', { code: 'ALREADY_REJECTED' });
  }
  if (payment.status !== 'pending') {
    throw makeHttpError(409, `Cannot reject payment in '${payment.status}' state`);
  }

  payment.status = 'rejected';
  payment.rejectedAt = nowIso();
  payment.rejectedBy = rejectedBy;
  db.payments[payment.id] = payment;
  writeLocalDb(db);

  return { status: 'rejected' };
}

function getRandomNumber(min, max) {
  return Math.random() * (max - min) + min;
}

function isValidNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPositiveAmount(value) {
  return isValidNumber(value) && value > 0;
}

function getSpinOutcome() {
  const roll = Math.random() * 100;
  const winRate = store.gameSettings.winRate;
  const minMult = store.gameSettings.minWinMultiplier || 1.5;
  const maxMult = store.gameSettings.maxWinMultiplier || 5;
  const jackpotEnabled = store.gameSettings.jackpotEnabled;
  const jackpotChance = store.gameSettings.jackpotChance || 1;
  const maxJackpot = store.gameSettings.maxMultiplier || 1000;
  let isWin = false;
  let isJackpot = false;
  let multiplier = 0;

  if (roll < winRate) {
    isWin = true;
    // Jackpot logic
    if (jackpotEnabled && Math.random() * 100 < jackpotChance) {
      multiplier = maxJackpot;
      isJackpot = true;
    } else {
      multiplier = Number(getRandomNumber(minMult, maxMult).toFixed(2));
    }
    // Apply profit margin (reduce win by margin %)
    if (store.gameSettings.profitMargin && multiplier > 0) {
      multiplier = Number((multiplier * (1 - store.gameSettings.profitMargin / 100)).toFixed(2));
    }
  }
  return {
    isWin,
    multiplier,
    isJackpot
  };
}

function requireAdmin(req, res, next) {
  const apiKey = req.headers['x-admin-key'];

  if (!apiKey || apiKey !== ADMIN_API_KEY) {
    return res.status(401).json({
      error: 'Unauthorized admin request'
    });
  }

  next();
}

app.get('/', (_req, res) => {
  res.json({
    message: 'Betting game backend is running',
    endpoints: ['/get-balance', '/update-balance', '/verify-payment', '/submit-payment', '/payments', '/approve-payment', '/admin/payment-submissions', '/admin/settings']
  });
});

app.get('/get-balance', requireFirebaseAuth, async (req, res) => {
  try {
    const userId = req.user.uid;
    const firestorePath = userFirestorePath(userId);

    if (firestore) {
      const userRef = firestore.collection('users').doc(userId);
      const userDoc = await userRef.get();
      const balance = userDoc.exists
        ? roundMoney(Number(userDoc.data().balance) || 0)
        : 0;

      logBalanceEvent('GET_BALANCE', {
        uid: userId,
        firestorePath,
        documentExists: userDoc.exists,
        balanceReturned: balance,
        tokenEmail: req.user.email || null
      });

      return res.json({
        balance,
        uid: userId,
        firestorePath
      });
    }

    const db = readLocalDb();
    const user = db.users[userId];
    const balance = user ? roundMoney(Number(user.balance) || 0) : 0;

    logBalanceEvent('GET_BALANCE', {
      uid: userId,
      firestorePath: `db.json → users.${userId}`,
      documentExists: !!user,
      balanceReturned: balance,
      tokenEmail: req.user.email || null
    });

    return res.json({
      balance,
      uid: userId,
      firestorePath: `db.json → users.${userId}`
    });
  } catch (error) {
    console.error('[get-balance] failed', error);
    return res.status(500).json({ error: 'Failed to get balance' });
  }
});

app.get('/update-balance', (_req, res) => {
  res.status(405).json({
    error: 'Use POST /update-balance with Authorization: Bearer <firebase_token>',
    body: { uid: 'string', amount: 'number', type: '"win" | "loss"', game: 'string' }
  });
});

app.post('/update-balance', requireFirebaseAuth, async (req, res) => {
  const uid = String(req.body.uid || req.user.uid || '').trim();
  const type = String(req.body.type || '').trim().toLowerCase();
  const game = String(req.body.game || 'unknown').trim() || 'unknown';
  const amount = req.body.amount;

  console.log('[update-balance] request', {
    uid,
    tokenUid: req.user.uid,
    type,
    game,
    amount
  });

  try {
    if (!uid) {
      return res.status(400).json({ success: false, error: 'uid is required' });
    }
    if (uid !== req.user.uid) {
      return res.status(403).json({ success: false, error: 'uid must match authenticated Firebase user' });
    }
    if (type !== 'win' && type !== 'loss') {
      return res.status(400).json({ success: false, error: 'type must be "win" or "loss"' });
    }

    let balanceBeforeLog = null;
    if (firestore) {
      const snap = await firestore.collection('users').doc(uid).get();
      balanceBeforeLog = snap.exists ? roundMoney(Number(snap.data().balance) || 0) : 0;
    } else {
      const db = readLocalDb();
      balanceBeforeLog = db.users[uid]
        ? roundMoney(Number(db.users[uid].balance) || 0)
        : 0;
    }
    console.log('[update-balance] balance before', {
      uid,
      firestorePath: userFirestorePath(uid),
      balanceBefore: balanceBeforeLog
    });

    const payload = { amount, type, game };
    const result = firestore
      ? await adjustGameBalanceInFirestore(uid, payload)
      : adjustGameBalanceLocal(uid, payload);

    console.log('[update-balance] success', {
      uid,
      status: 200,
      balanceAfter: result.balanceAfter
    });

    return res.json({
      success: true,
      uid,
      firestorePath: result.firestorePath || userFirestorePath(uid),
      balance: result.balanceAfter,
      balanceBefore: result.balanceBefore,
      balanceAfter: result.balanceAfter,
      type,
      game,
      amount: normalizeAmount(amount)
    });
  } catch (error) {
    const status = error.status || 500;
    console.error('[update-balance] failed', {
      uid,
      status,
      message: error.message
    });
    return res.status(status).json({
      success: false,
      error: error.message || 'Failed to update balance'
    });
  }
});

app.post('/create-order', requireFirebaseAuth, async (req, res) => {
  try {
    const amount = normalizeAmount(req.body.amount);
    if (!amount) {
      return res.status(400).json({ error: 'amount must be a positive number' });
    }

    const options = {
      amount: amount * 100,
      currency: "INR",
      receipt: "receipt_" + Date.now()
    };

    const order = await razorpay.orders.create(options);
    return res.json(order);
  } catch (error) {
    console.error("Order Error:", error);
    return res.status(500).json({ error: error.message || 'Unable to create order' });
  }
});

app.post('/verify-payment', requireFirebaseAuth, async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, amount } = req.body;
    const userId = req.user.uid;
    const firestorePath = userFirestorePath(userId);

    console.log('[verify-payment] start', {
      uid: userId,
      firestorePath,
      razorpay_payment_id,
      amountRaw: amount
    });

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
       return res.status(400).json({ success: false, error: 'Missing Razorpay parameters' });
    }

    const body = razorpay_order_id + "|" + razorpay_payment_id;
    const expected = crypto
      .createHmac("sha256", process.env.RAZORPAY_SECRET_KEY)
      .update(body.toString())
      .digest("hex");

    if (expected !== razorpay_signature) {
      return res.status(400).json({ success: false, error: 'Invalid signature' });
    }

    const rupeesAmount = parseDepositRupees(amount);
    if (!rupeesAmount) {
      return res.status(400).json({ success: false, error: 'Invalid amount' });
    }

    const existing = await findPaymentByTransactionId(razorpay_payment_id);
    if (existing) {
      const user = await getUserByUid(userId);
      const balance = user ? roundMoney(Number(user.balance) || 0) : 0;
      console.log('[verify-payment] already processed', {
        uid: userId,
        firestorePath,
        balance
      });
      return res.json({
        success: true,
        message: 'Already processed',
        balance,
        uid: userId,
        firestorePath
      });
    }

    const approvedAt = nowIso();
    let previousBalance = 0;
    let updatedBalance = 0;

    if (firestore) {
      const credit = await creditUserBalanceInFirestore(
        userId,
        rupeesAmount,
        'verify-payment'
      );
      previousBalance = credit.previousBalance;
      updatedBalance = credit.updatedBalance;

      const walletTxRef = firestore.collection('walletTransactions').doc();
      await walletTxRef.set({
        userId,
        transactionId: razorpay_payment_id,
        type: 'deposit_approved',
        amount: rupeesAmount,
        previousBalance,
        updatedBalance,
        createdAt: approvedAt
      });

      const paymentRef = firestore.collection('payments').doc(`pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
      await paymentRef.set({
        userId,
        userName: req.user.name || req.user.email || 'PLAYER',
        userPhone: req.user.phone_number || req.user.email || '',
        amount: rupeesAmount,
        transactionId: razorpay_payment_id,
        status: 'approved',
        createdAt: Date.now(),
        timestamp: approvedAt,
        approvedAt,
        previousBalance,
        updatedBalance
      });

      logBalanceEvent('PAYMENT_SUCCESS', {
        uid: userId,
        firestorePath,
        oldBalance: previousBalance,
        newBalance: updatedBalance,
        paymentDoc: paymentRef.path,
        walletTxDoc: walletTxRef.path,
        tokenEmail: req.user.email || null,
        source: 'verify-payment'
      });
    } else {
      const db = readLocalDb();
      let user = db.users[userId];
      if (!user) {
        user = { uid: userId, balance: 0, createdAt: approvedAt, updatedAt: approvedAt };
      }
      previousBalance = roundMoney(Number(user.balance) || 0);
      updatedBalance = roundMoney(previousBalance + rupeesAmount);

      user.balance = updatedBalance;
      user.updatedAt = approvedAt;
      db.users[userId] = user;

      const pId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      db.payments[pId] = {
        id: pId,
        userId,
        amount: rupeesAmount,
        transactionId: razorpay_payment_id,
        status: 'approved',
        createdAt: Date.now(),
        timestamp: approvedAt,
        approvedAt,
        previousBalance,
        updatedBalance
      };
      writeLocalDb(db);

      logBalanceEvent('PAYMENT_SUCCESS', {
        uid: userId,
        firestorePath: `db.json → users.${userId}`,
        oldBalance: previousBalance,
        newBalance: updatedBalance,
        tokenEmail: req.user.email || null,
        source: 'verify-payment-local'
      });
    }

    return res.json({
      success: true,
      balance: updatedBalance,
      uid: userId,
      firestorePath,
      previousBalance,
      newBalance: updatedBalance
    });
  } catch (error) {
    console.error('[verify-payment] failed', error);
    return res.status(500).json({ success: false, error: error.message || 'Verification failed' });
  }
});

app.post('/submit-payment', requireFirebaseAuth, async (req, res) => {
  try {
    const userId = String(req.body.userId || req.user.uid || '').trim();
    const amount = normalizeAmount(req.body.amount);
    const transactionId = String(req.body.transactionId || '').trim();
    const upiId = String(req.body.upiId || '').trim();
    const status = String(req.body.status || 'pending').trim().toLowerCase();
    const createdAt = Number(req.body.createdAt || Date.now());

    if (!userId) {
      return res.status(400).json({ error: 'userId is required' });
    }
    if (userId !== req.user.uid) {
      return res.status(403).json({ error: 'userId must match authenticated Firebase user' });
    }

    if (!transactionId) {
      return res.status(400).json({ error: 'transactionId is required' });
    }
    if (!amount) {
      return res.status(400).json({ error: 'amount must be a positive number' });
    }
    if (!Number.isFinite(createdAt) || createdAt <= 0) {
      return res.status(400).json({ error: 'createdAt must be a valid timestamp' });
    }
    if (status !== 'pending') {
      return res.status(400).json({ error: 'status must be pending for new submissions' });
    }

    const existing = await findPaymentByTransactionId(transactionId);
    if (existing) {
      return res.status(409).json({
        error: 'transactionId already exists',
        status: existing.status
      });
    }

    await getOrCreateUser(userId, {
      email: req.user.email || '',
      phone: req.user.phone_number || '',
      name: req.user.name || ''
    });

    const submission = {
      id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      userId,
      userName: req.user.name || req.user.email || 'PLAYER',
      userPhone: req.user.phone_number || req.user.email || '',
      amount,
      transactionId,
      upiId,
      status,
      createdAt,
      timestamp: new Date(createdAt).toISOString()
    };

    await createPaymentSubmission(submission);

    return res.status(201).json({
      success: true,
      message: 'Payment submitted and pending approval',
      submission
    });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Unable to submit payment' });
  }
});

app.get('/payments', requireFirebaseAuth, async (req, res) => {
  try {
    const submissions = await listPaymentsByUser(req.user.uid);
    return res.json({ submissions });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Unable to fetch payments' });
  }
});

app.get('/admin/payment-submissions', requireFirebaseAuth, requireAdminUser, async (_req, res) => {
  try {
    const statusFilter = String(_req.query.status || '').trim().toLowerCase();
    const status = statusFilter === 'pending' || statusFilter === 'approved' || statusFilter === 'rejected'
      ? statusFilter
      : '';

    const submissions = await listAllPayments(status);
    const uniqueUserIds = [...new Set(submissions.map(sub => sub.userId).filter(Boolean))];
    const users = await Promise.all(uniqueUserIds.map(uid => getUserByUid(uid)));
    const balanceByUid = new Map();
    users.forEach(user => {
      if (user && user.uid) {
        balanceByUid.set(user.uid, roundMoney(Number(user.balance) || 0));
      }
    });

    const enriched = submissions.map(sub => ({
      ...sub,
      _userId: sub.userId,
      _userName: sub.userName || 'PLAYER',
      _userPhone: sub.userPhone || '',
      _userBalance: balanceByUid.get(sub.userId) || 0
    }));

    return res.json({ submissions: enriched });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Unable to fetch payment submissions' });
  }
});

app.post('/approve-payment', requireFirebaseAuth, requireAdminUser, async (req, res) => {
  try {
    const transactionId = String(req.body.transactionId || '').trim();
    const userId = String(req.body.userId || '').trim();
    const amount = req.body.amount;

    if (!transactionId || !userId) {
      return res.status(400).json({ error: 'transactionId and userId are required' });
    }

    const result = await approvePayment({
      transactionId,
      userId,
      amount,
      approvedBy: req.user.uid
    });

    return res.json({
      message: 'Payment approved',
      transactionId,
      userId,
      status: 'approved',
      updatedBalance: result.updatedBalance
    });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Unable to approve payment' });
  }
});

app.post('/reject-payment', requireFirebaseAuth, requireAdminUser, async (req, res) => {
  try {
    const transactionId = String(req.body.transactionId || '').trim();
    const userId = String(req.body.userId || '').trim();

    if (!transactionId || !userId) {
      return res.status(400).json({ error: 'transactionId and userId are required' });
    }

    await rejectPayment({
      transactionId,
      userId,
      rejectedBy: req.user.uid
    });

    return res.json({
      message: 'Payment rejected',
      transactionId,
      userId,
      status: 'rejected'
    });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Unable to reject payment' });
  }
});

app.post('/spin', (req, res) => {
  const { bet } = req.body;

  if (!isPositiveAmount(bet)) {
    return res.status(400).json({
      error: 'Bet amount must be a positive number'
    });
  }

  if (bet > store.user.balance) {
    return res.status(400).json({
      error: 'Insufficient balance',
      balance: store.user.balance
    });
  }

  store.user.balance -= bet;

  const outcome = getSpinOutcome();
  let win = 0;

  if (outcome.isWin) {
    win = Number((bet * outcome.multiplier).toFixed(2));
    store.user.balance += win;
  }

  return res.json({
    win,
    balance: Number(store.user.balance.toFixed(2))
  });
});

app.post('/admin/reset-balance', requireAdmin, (req, res) => {
  // If using a database or user list, update all users here. For now, update in-memory user.
  store.user.balance = 500;
  return res.json({ message: 'All user balances reset to 500.' });
});

app.post('/admin/settings', requireAdmin, (req, res) => {
  const {
    winRate,
    jackpotEnabled,
    minWinMultiplier,
    maxWinMultiplier,
    jackpotChance,
    freeSpinEnabled,
    freeSpinTrigger,
    freeSpinCount,
    maxMultiplier,
    profitMargin
  } = req.body;

  if (winRate !== undefined) {
    if (!isValidNumber(winRate) || winRate < 0 || winRate > 100) {
      return res.status(400).json({ error: 'winRate must be between 0 and 100' });
    }
    store.gameSettings.winRate = winRate;
  }

  if (jackpotEnabled !== undefined) {
    if (typeof jackpotEnabled !== 'boolean') {
      return res.status(400).json({ error: 'jackpotEnabled must be true or false' });
    }
    store.gameSettings.jackpotEnabled = jackpotEnabled;
  }

  if (minWinMultiplier !== undefined) {
    if (!isValidNumber(minWinMultiplier) || minWinMultiplier < 0.1) {
      return res.status(400).json({ error: 'minWinMultiplier must be >= 0.1' });
    }
    store.gameSettings.minWinMultiplier = minWinMultiplier;
  }

  if (maxWinMultiplier !== undefined) {
    if (!isValidNumber(maxWinMultiplier) || maxWinMultiplier < store.gameSettings.minWinMultiplier) {
      return res.status(400).json({ error: 'maxWinMultiplier must be >= minWinMultiplier' });
    }
    store.gameSettings.maxWinMultiplier = maxWinMultiplier;
  }

  if (jackpotChance !== undefined) {
    if (!isValidNumber(jackpotChance) || jackpotChance < 0 || jackpotChance > 100) {
      return res.status(400).json({ error: 'jackpotChance must be between 0 and 100' });
    }
    store.gameSettings.jackpotChance = jackpotChance;
  }

  if (freeSpinEnabled !== undefined) {
    if (typeof freeSpinEnabled !== 'boolean') {
      return res.status(400).json({ error: 'freeSpinEnabled must be true or false' });
    }
    store.gameSettings.freeSpinEnabled = freeSpinEnabled;
  }

  if (freeSpinTrigger !== undefined) {
    if (!Number.isInteger(freeSpinTrigger) || freeSpinTrigger < 1) {
      return res.status(400).json({ error: 'freeSpinTrigger must be an integer greater than 0' });
    }
    store.gameSettings.freeSpinTrigger = freeSpinTrigger;
  }

  if (freeSpinCount !== undefined) {
    if (!Number.isInteger(freeSpinCount) || freeSpinCount < 1) {
      return res.status(400).json({ error: 'freeSpinCount must be an integer greater than 0' });
    }
    store.gameSettings.freeSpinCount = freeSpinCount;
  }

  if (maxMultiplier !== undefined) {
    if (!isValidNumber(maxMultiplier) || maxMultiplier < 1) {
      return res.status(400).json({ error: 'maxMultiplier must be greater than 0' });
    }
    store.gameSettings.maxMultiplier = maxMultiplier;
  }

  if (profitMargin !== undefined) {
    if (!isValidNumber(profitMargin) || profitMargin < 0 || profitMargin > 100) {
      return res.status(400).json({ error: 'profitMargin must be between 0 and 100' });
    }
    store.gameSettings.profitMargin = profitMargin;
  }

  return res.json({
    message: 'Game settings updated successfully',
    gameSettings: store.gameSettings
  });
});

app.use((req, res) => {
  res.status(404).json({
    error: `Route not found: ${req.method} ${req.originalUrl}`
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running at http://0.0.0.0:${PORT}`);
  console.log('Admin settings route protected with x-admin-key header');
  console.log('Registered game wallet routes: GET/POST /update-balance, GET /get-balance');
});
