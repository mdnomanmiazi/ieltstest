import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, initDb } from './db/init.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const PROD = env.NODE_ENV === 'production';

// ---------------------------------------------------------------- config
const CFG = {
  port: Number(env.PORT) || 3000,
  appUrl: (env.APP_URL || `http://localhost:${Number(env.PORT) || 3000}`).replace(/\/+$/, ''),
  jwtSecret: env.JWT_SECRET || (PROD ? '' : 'dev-only-secret'),
  gemini: { key: env.GEMINI_API_KEY || '', model: env.GEMINI_MODEL || 'gemini-2.5-flash' },
  stt: {
    bases: [env.STT_URL || 'http://whisper-stt:8000', env.STT_URL_FALLBACK || 'https://stt.station.com.bd'],
    model: env.STT_MODEL || 'Systran/faster-whisper-small.en',
  },
  tts: {
    bases: [env.TTS_URL || 'http://kokoro-tts:8880', env.TTS_URL_FALLBACK || 'https://tts.station.com.bd'],
    defaultVoice: env.TTS_DEFAULT_VOICE || 'bf_emma',
  },
  ssl: {
    storeId: env.SSL_STORE_ID || '',
    storePass: env.SSL_STORE_PASSWORD || '',
    sandbox: String(env.SSL_SANDBOX ?? 'true').toLowerCase() !== 'false',
  },
  price: Number(env.PLAN_PRICE) || 499,
  days: Number(env.PLAN_DAYS) || 30,
  demoEnabled: String(env.DEMO_ENABLED ?? 'true').toLowerCase() !== 'false',
  lockStaleMinutes: 3,
};
if (!CFG.jwtSecret) {
  console.error('FATAL: JWT_SECRET must be set in production.');
  process.exit(1);
}
const VOICES = new Set(['bf_emma', 'bm_george']);
const SSL_BASE = CFG.ssl.sandbox ? 'https://sandbox.sslcommerz.com' : 'https://securepay.sslcommerz.com';

// ---------------------------------------------------------------- app
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false, crossOriginOpenerPolicy: false }));
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Try again later.' } });
const turnLimiter = rateLimit({ windowMs: 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false, message: { error: 'Slow down a little.' } });

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra });

// ---------------------------------------------------------------- auth helpers
function issueSession(res, user) {
  const sid = crypto.randomBytes(24).toString('hex'); // the "sessionToken" bound to the speaking lock
  const token = jwt.sign({ uid: user.id, sid }, CFG.jwtSecret, { expiresIn: '30d' });
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax', secure: PROD, maxAge: 30 * 24 * 3600 * 1000, path: '/' });
  return { token, sessionToken: sid };
}

const USER_SELECT = `SELECT id, name, email, phone, created_at, demo_used, subscription_expires_at,
  (subscription_expires_at IS NOT NULL AND subscription_expires_at > NOW()) AS active,
  COALESCE(EXTRACT(EPOCH FROM (subscription_expires_at - NOW())), 0)::float8 AS secs_left
  FROM users WHERE id = $1`;

function publicUser(u) {
  const secs = u.active ? u.secs_left : 0;
  return {
    id: u.id, name: u.name, email: u.email, phone: u.phone, createdAt: u.created_at, demoUsed: u.demo_used,
    subscription: {
      active: !!u.active,
      expiresAt: u.subscription_expires_at ? new Date(Date.now() + u.secs_left * 1000).toISOString() : null,
      daysRemaining: u.active ? Math.ceil(secs / 86400) : 0,
      secondsRemaining: Math.max(0, Math.floor(secs)),
      price: CFG.price, planDays: CFG.days,
    },
  };
}

async function loadAuth(req) {
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const token = req.cookies?.token || bearer;
  if (!token) return null;
  try {
    const p = jwt.verify(token, CFG.jwtSecret);
    const { rows } = await pool.query(USER_SELECT, [p.uid]);
    if (!rows[0]) return null;
    return { user: rows[0], sid: p.sid };
  } catch { return null; }
}

const requireAuth = wrap(async (req, res, next) => {
  const a = await loadAuth(req);
  if (!a) return fail(res, 401, 'Please log in to continue.', { code: 'AUTH_REQUIRED' });
  req.user = a.user; req.sid = a.sid;
  next();
});

// ---------------------------------------------------------------- auth routes
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

app.post('/api/auth/register', authLimiter, wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const phone = String(req.body.phone || '').replace(/[\s-]/g, '');
  const password = String(req.body.password || '');
  if (name.length < 2) return fail(res, 400, 'Please enter your full name.');
  if (!EMAIL_RE.test(email)) return fail(res, 400, 'Please enter a valid email address.');
  if (!/^\+?\d{9,15}$/.test(phone)) return fail(res, 400, 'Please enter a valid phone number (e.g. 01XXXXXXXXX).');
  if (password.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  const hash = await bcrypt.hash(password, 11);
  try {
    const { rows } = await pool.query(
      'INSERT INTO users (name, email, phone, password_hash) VALUES ($1,$2,$3,$4) RETURNING id', [name, email, phone, hash]);
    const { rows: u } = await pool.query(USER_SELECT, [rows[0].id]);
    const s = issueSession(res, u[0]);
    res.status(201).json({ user: publicUser(u[0]), ...s });
  } catch (e) {
    if (e.code === '23505') return fail(res, 409, 'An account with this email already exists. Please log in.');
    throw e;
  }
}));

app.post('/api/auth/login', authLimiter, wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const { rows } = await pool.query('SELECT id, password_hash FROM users WHERE email = $1', [email]);
  const ok = rows[0] && (await bcrypt.compare(password, rows[0].password_hash));
  if (!ok) return fail(res, 401, 'Incorrect email or password.');
  const { rows: u } = await pool.query(USER_SELECT, [rows[0].id]);
  const s = issueSession(res, u[0]);
  res.json({ user: publicUser(u[0]), ...s });
}));

app.post('/api/auth/logout', wrap(async (req, res) => {
  const a = await loadAuth(req);
  if (a) await pool.query('UPDATE users SET active_session_token = NULL WHERE id = $1 AND active_session_token = $2', [a.user.id, a.sid]);
  res.clearCookie('token', { path: '/' });
  res.json({ ok: true });
}));

app.get('/api/me', wrap(async (req, res) => {
  const a = await loadAuth(req);
  res.json({ user: a ? publicUser(a.user) : null });
}));

app.get('/api/dashboard', requireAuth, wrap(async (req, res) => {
  const [results, payments] = await Promise.all([
    pool.query('SELECT id, overall_band, scores, created_at FROM speaking_results WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30', [req.user.id]),
    pool.query('SELECT tran_id, amount, status, created_at, validated_at FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20', [req.user.id]),
  ]);
  res.json({
    user: publicUser(req.user),
    results: results.rows.map((r) => ({ id: r.id, overallBand: Number(r.overall_band), scores: r.scores, createdAt: r.created_at })),
    payments: payments.rows,
  });
}));

// ---------------------------------------------------------------- tests catalog
// The public catalog omits each test's source URL; the URL is only released to logged-in users
// through GET /api/tests/:id, so a test cannot be launched anonymously from the site.
const CATALOG = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'tests.json'), 'utf8'));
const TEST_BY_ID = new Map(CATALOG.tests.map((t) => [t.id, t]));
const PUBLIC_CATALOG_JSON = JSON.stringify({ meta: CATALOG.meta, tests: CATALOG.tests.map(({ url, ...t }) => t) });

app.get('/api/tests', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600').type('application/json').send(PUBLIC_CATALOG_JSON);
});

app.get('/api/tests/:id', requireAuth, (req, res) => {
  const test = TEST_BY_ID.get(req.params.id);
  if (!test) return fail(res, 404, 'Test not found.');
  res.set('Cache-Control', 'no-store').json({ test });
});

// ---------------------------------------------------------------- per-user progress (completion + notes)
const progressLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false, message: { error: 'Slow down a little.' } });
const NOTE_MAX = 4000;
const knownTest = (id) => typeof id === 'string' && TEST_BY_ID.has(id);

/** All completed test ids + a short preview of every note (full text via GET .../note/:testId). */
app.get('/api/user/progress', requireAuth, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT test_id, completed, completed_at, LEFT(note, 140) AS preview, note_updated_at, (note <> '') AS has_note
     FROM user_test_progress WHERE user_id = $1`, [req.user.id]);
  const completed = [], notes = {};
  for (const r of rows) {
    if (r.completed) completed.push(r.test_id);
    if (r.has_note) notes[r.test_id] = { preview: r.preview, updatedAt: r.note_updated_at };
  }
  res.set('Cache-Control', 'no-store').json({ completed, notes });
}));

app.post('/api/user/progress/complete', requireAuth, progressLimiter, wrap(async (req, res) => {
  const { testId } = req.body;
  if (!knownTest(testId)) return fail(res, 404, 'Unknown test.');
  if (typeof req.body.completed !== 'boolean') return fail(res, 400, '"completed" must be true or false.');
  const done = req.body.completed;
  await pool.query(
    `INSERT INTO user_test_progress (user_id, test_id, completed, completed_at)
     VALUES ($1, $2, $3::boolean, CASE WHEN $3::boolean THEN NOW() END)
     ON CONFLICT (user_id, test_id) DO UPDATE
       SET completed = $3::boolean, completed_at = CASE WHEN $3::boolean THEN NOW() ELSE NULL END`,
    [req.user.id, testId, done]);
  await pool.query(`DELETE FROM user_test_progress WHERE user_id = $1 AND test_id = $2 AND NOT completed AND note = ''`, [req.user.id, testId]);
  res.json({ testId, completed: done });
}));

app.get('/api/user/progress/note/:testId', requireAuth, wrap(async (req, res) => {
  if (!knownTest(req.params.testId)) return fail(res, 404, 'Unknown test.');
  const { rows } = await pool.query('SELECT note, note_updated_at FROM user_test_progress WHERE user_id = $1 AND test_id = $2', [req.user.id, req.params.testId]);
  res.set('Cache-Control', 'no-store').json({ testId: req.params.testId, note: rows[0]?.note || '', updatedAt: rows[0]?.note_updated_at || null });
}));

app.post('/api/user/progress/note', requireAuth, progressLimiter, wrap(async (req, res) => {
  const { testId } = req.body;
  if (!knownTest(testId)) return fail(res, 404, 'Unknown test.');
  const note = String(req.body.note ?? '').replace(/\r\n/g, '\n').trim();
  if (note.length > NOTE_MAX) return fail(res, 400, `Notes can be up to ${NOTE_MAX} characters.`);
  await pool.query(
    `INSERT INTO user_test_progress (user_id, test_id, note, note_updated_at) VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_id, test_id) DO UPDATE SET note = $3, note_updated_at = NOW()`,
    [req.user.id, testId, note]);
  await pool.query(`DELETE FROM user_test_progress WHERE user_id = $1 AND test_id = $2 AND NOT completed AND note = ''`, [req.user.id, testId]);
  res.json({ testId, note, hasNote: note !== '', preview: note.slice(0, 140) });
}));

// ---------------------------------------------------------------- speaking: single-device lock
const lockMsg = 'Your account is already running a speaking test on another device or browser. '
  + 'One subscription can only be used by one student at a time. Finish or close the other session '
  + `(or wait about ${CFG.lockStaleMinutes} minutes) and try again.`;

async function acquireLock(userId, sid) {
  const { rowCount } = await pool.query(
    `UPDATE users SET active_session_token = $2, active_session_seen_at = NOW()
     WHERE id = $1 AND (active_session_token IS NULL OR active_session_token = $2
        OR active_session_seen_at IS NULL OR active_session_seen_at < NOW() - ($3 || ' minutes')::interval)`,
    [userId, sid, String(CFG.lockStaleMinutes)]);
  return rowCount === 1;
}
async function touchLock(userId, sid) {
  const { rowCount } = await pool.query(
    'UPDATE users SET active_session_seen_at = NOW() WHERE id = $1 AND active_session_token = $2', [userId, sid]);
  return rowCount === 1;
}
const releaseLock = (userId, sid) =>
  pool.query('UPDATE users SET active_session_token = NULL, active_session_seen_at = NULL WHERE id = $1 AND active_session_token = $2', [userId, sid]);

app.post('/api/speaking/start', requireAuth, wrap(async (req, res) => {
  const subscribed = !!req.user.active;
  if (!subscribed && (!CFG.demoEnabled || req.user.demo_used)) {
    return fail(res, 402, 'An active plan is required for the AI Speaking Examiner.', { code: 'SUBSCRIPTION_REQUIRED' });
  }
  if (!(await acquireLock(req.user.id, req.sid))) return fail(res, 409, lockMsg, { code: 'SESSION_IN_USE' });
  res.json({ ok: true, subscribed, demo: !subscribed, voices: [...VOICES] });
}));

app.post('/api/speaking/heartbeat', requireAuth, wrap(async (req, res) => {
  if (!(await touchLock(req.user.id, req.sid))) return fail(res, 409, lockMsg, { code: 'SESSION_IN_USE' });
  res.json({ ok: true });
}));

app.post('/api/speaking/end', requireAuth, wrap(async (req, res) => {
  await releaseLock(req.user.id, req.sid);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- voice service helpers
/** Tries each base URL in order (internal Docker first, then public HTTPS). */
async function callService(bases, urlPath, makeInit, timeoutMs, label) {
  let lastErr;
  for (const base of bases.filter(Boolean)) {
    try {
      const r = await fetch(base.replace(/\/+$/, '') + urlPath, { ...makeInit(), signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`${label} ${base} responded ${r.status}`);
      return r;
    } catch (e) { lastErr = e; console.warn(`[${label}] ${e.message}`); }
  }
  throw lastErr || new Error(`${label} unavailable`);
}

const HALLUCINATIONS = /^(you|thank you\.?|thanks\.?|thanks for watching\.?|thank you for watching\.?|bye\.?|\.+|\[.*\]|\(.*\)|uh|um|hmm+|mm+)$/i;

async function transcribe(buf, mime) {
  const ext = /mp4|aac|m4a/.test(mime) ? 'mp4' : /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : 'webm';
  const r = await callService(CFG.stt.bases, '/v1/audio/transcriptions', () => {
    const fd = new FormData();
    fd.append('file', new Blob([buf], { type: mime || 'audio/webm' }), `speech.${ext}`);
    fd.append('model', CFG.stt.model);
    fd.append('language', 'en');
    fd.append('response_format', 'json');
    return { method: 'POST', body: fd };
  }, 30000, 'stt');
  const data = await r.json();
  return String(data.text || '').trim();
}

async function synthesize(text, voice) {
  const r = await callService(CFG.tts.bases, '/v1/audio/speech', () => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'kokoro', input: text, voice, response_format: 'mp3' }),
  }), 20000, 'tts');
  return Buffer.from(await r.arrayBuffer()).toString('base64');
}

async function gemini({ system, contents, maxTokens = 400, temperature = 0.7 }) {
  if (!CFG.gemini.key) throw new Error('GEMINI_API_KEY is not configured');
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${CFG.gemini.model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': CFG.gemini.key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { temperature, maxOutputTokens: maxTokens, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } },
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const data = await r.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  const clean = text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  try { return JSON.parse(clean); } catch { return { _raw: clean }; }
}

function limitWords(text, max = 35) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ');
  if (words.length <= max) return words.join(' ');
  const cut = words.slice(0, max).join(' ');
  const end = Math.max(cut.lastIndexOf('?'), cut.lastIndexOf('.'), cut.lastIndexOf('!'));
  return end > 20 ? cut.slice(0, end + 1) : cut.replace(/[,;:\s]+$/, '') + '.';
}

// ---------------------------------------------------------------- speaking: examiner brain
const EXAMINER_SYSTEM = `You are a certified British IELTS Speaking examiner conducting a live, spoken test with a candidate. Your reply will be converted to speech.
RULES:
- Speak in natural British English: calm, polite, neutral and professional. Never praise or grade answers ("great answer", "good", "correct" are forbidden). Short neutral acknowledgements such as "I see." or "Thank you." are fine.
- NEVER correct the candidate's mistakes or give feedback during the test.
- Every "reply" MUST be under 35 words. One question at a time. No lists, no markdown, no emojis, no stage directions.
- If the candidate's last answer was very short or unclear, still follow the current instruction.
- Reply ONLY with JSON in the exact shape requested.`;

const PLAN = [
  { part: 1, text: 'Greet the candidate briefly, say you are the examiner, and ask for their full name and what you should call them.' },
  { part: 1, text: 'Acknowledge briefly, then ask ONE short Part 1 question about whether they work or study (and what).' },
  { part: 1, text: 'Ask ONE short Part 1 question on a familiar everyday topic (for example hometown, hobbies, food, daily routine or technology).' },
  { part: 1, text: 'Ask ONE short Part 1 question on a different familiar topic from the previous one.' },
  { part: 2, cue: true, text: 'Introduce Part 2: say you will give them a topic, they have one minute to prepare and may make notes, then should speak for one to two minutes. Do NOT read the topic aloud. Put a fresh IELTS cue card in "cueCard": {"topic": "Describe ...", "points": ["You should say:" items, exactly 4 short items]}.' },
  { part: 2, text: 'Thank them and ask ONE brief rounding-off question about the same Part 2 topic (answerable in a sentence or two).' },
  { part: 3, text: 'Say you would like to discuss some more general questions related to the Part 2 topic, then ask ONE abstract Part 3 question.' },
  { part: 3, text: 'Ask ONE further abstract Part 3 question that develops the discussion (society, change over time, or comparison).' },
  { part: 3, text: 'Ask ONE further abstract Part 3 question, perhaps about causes, consequences or the future.' },
  { part: 3, text: 'Ask ONE final abstract Part 3 question that invites an opinion with reasons.' },
  { part: 3, final: true, text: 'Thank the candidate, tell them that is the end of the speaking test. Do not ask a question.' },
];

function sanitizeHistory(raw) {
  let h;
  try { h = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { h = []; }
  if (!Array.isArray(h)) h = [];
  return h.slice(-40).map((m) => ({
    role: m?.role === 'student' ? 'student' : 'examiner',
    text: String(m?.text || '').slice(0, 4000),
    part: [1, 2, 3].includes(Number(m?.part)) ? Number(m.part) : 1,
  })).filter((m) => m.text);
}

function buildContents(history) {
  const contents = [{ role: 'user', parts: [{ text: '[The candidate is seated. Begin the test.]' }] }];
  for (const m of history) {
    const role = m.role === 'student' ? 'user' : 'model';
    const last = contents[contents.length - 1];
    if (last.role === role) last.parts[0].text += ' ' + m.text; else contents.push({ role, parts: [{ text: m.text }] });
  }
  if (contents[contents.length - 1].role !== 'user') contents.push({ role: 'user', parts: [{ text: '[Continue.]' }] });
  return contents;
}

app.post('/api/speaking-turn', requireAuth, turnLimiter, upload.single('audio'), wrap(async (req, res) => {
  const { user, sid } = req;
  const isStart = req.body.start === '1' || req.body.start === 'true';
  const voice = VOICES.has(req.body.voice) ? req.body.voice : CFG.tts.defaultVoice;
  let history = sanitizeHistory(req.body.history);
  const studentTurns = history.filter((m) => m.role === 'student').length;

  // 1. subscription + single-device lock
  if (!(await touchLock(user.id, sid))) return fail(res, 409, lockMsg, { code: 'SESSION_IN_USE' });
  const subscribed = !!user.active;
  let demoEnded = false;
  if (!subscribed) {
    const demoOk = CFG.demoEnabled && (isStart ? !user.demo_used : studentTurns === 0);
    if (!demoOk) return fail(res, 402, 'Your free demo has ended. Subscribe to continue the full speaking test.', { code: 'SUBSCRIPTION_REQUIRED' });
    if (!isStart) {
      await pool.query('UPDATE users SET demo_used = TRUE WHERE id = $1', [user.id]);
      demoEnded = true;
    }
  }

  // 2. speech-to-text (skipped for the opening examiner turn)
  let studentText = '';
  if (!isStart) {
    if (!req.file || req.file.size < 1500) return res.json({ ignored: true, reason: 'empty' });
    try {
      studentText = await transcribe(req.file.buffer, req.file.mimetype);
    } catch (e) {
      console.error('[stt] failed:', e.message);
      return fail(res, 502, 'Speech recognition is temporarily unavailable. Please try again.', { code: 'STT_DOWN' });
    }
    if (studentText.length < 2 || HALLUCINATIONS.test(studentText) || !/[a-z0-9]/i.test(studentText)) {
      if (demoEnded) await pool.query('UPDATE users SET demo_used = FALSE WHERE id = $1', [user.id]); // do not burn the demo on noise
      return res.json({ ignored: true, reason: 'noise' });
    }
    history.push({ role: 'student', text: studentText, part: PLAN[Math.min(studentTurns, PLAN.length - 1)].part });
  }

  // 3. examiner reply (the server decides which part/question comes next)
  const n = history.filter((m) => m.role === 'student').length;
  const step = PLAN[Math.min(n, PLAN.length - 1)];
  const shape = step.cue ? '{"reply": string, "cueCard": {"topic": string, "points": string[4]}}' : '{"reply": string}';
  const system = `${EXAMINER_SYSTEM}\n\nCURRENT INSTRUCTION (IELTS Speaking Part ${step.part}): ${step.text}\nJSON shape: ${shape}`;
  let out;
  try {
    out = await gemini({ system, contents: buildContents(history), maxTokens: 500 });
  } catch (e) {
    console.error('[gemini] failed:', e.message);
    return fail(res, 502, 'The examiner is temporarily unavailable. Please try again in a moment.', { code: 'LLM_DOWN' });
  }
  let examinerText = limitWords(out.reply || out._raw || '');
  if (!examinerText) return fail(res, 502, 'The examiner did not respond. Please try again.', { code: 'LLM_EMPTY' });

  let cueCard = null;
  if (step.cue) {
    const pts = Array.isArray(out.cueCard?.points) ? out.cueCard.points.map((p) => String(p)).slice(0, 5) : [];
    cueCard = {
      topic: String(out.cueCard?.topic || 'Describe a place you enjoy visiting.'),
      points: pts.length ? pts : ['where it is', 'how often you go there', 'what you do there', 'and explain why you enjoy it'],
    };
  }
  history.push({ role: 'examiner', text: examinerText, part: step.part });

  // 4. text-to-speech (client falls back to browser voice if this fails)
  let audioBase64 = null;
  try { audioBase64 = await synthesize(examinerText, voice); } catch (e) { console.error('[tts] failed:', e.message); }

  res.json({
    studentText, examinerText, audioBase64, part: step.part, history, cueCard,
    finished: !!step.final, demoEnded,
  });
}));

// ---------------------------------------------------------------- speaking: score
const SCORE_SYSTEM = `You are a senior IELTS Speaking examiner. You are given the transcript of a full mock speaking test (Parts 1-3). Assess ONLY the candidate's lines using the official IELTS Speaking band descriptors.
Return ONLY JSON:
{"overallBand": number, "fluencyCoherence": number, "lexicalResource": number, "grammaticalRange": number, "pronunciationNotes": string, "actionableTips": string[]}
- Bands are 0-9 in steps of 0.5; overallBand is the average of the four criteria (pronunciation estimated from the transcript) rounded to the nearest 0.5.
- The transcript is text only: say plainly in pronunciationNotes that pronunciation is estimated from the transcript (word choice, apparent clarity, fillers) and cannot be fully judged without audio.
- actionableTips: 4 to 6 specific, concrete tips that quote or reference things the candidate actually said.
- Be honest and calibrated; short or very simple answers must not score above band 5.`;

const band = (v) => Math.min(9, Math.max(0, Math.round((Number(v) || 0) * 2) / 2));

app.post('/api/speaking-score', requireAuth, turnLimiter, wrap(async (req, res) => {
  if (!req.user.active) return fail(res, 402, 'Band scorecards are available with an active plan.', { code: 'SUBSCRIPTION_REQUIRED' });
  const history = sanitizeHistory(req.body.history);
  const studentWords = history.filter((m) => m.role === 'student').reduce((s, m) => s + m.text.split(/\s+/).length, 0);
  if (history.filter((m) => m.role === 'student').length < 3 || studentWords < 40) {
    return fail(res, 400, 'The test is too short to score. Answer at least a few questions first.', { code: 'TOO_SHORT' });
  }
  const transcript = history.map((m) => `${m.role === 'student' ? 'CANDIDATE' : 'EXAMINER'} (Part ${m.part}): ${m.text}`).join('\n');
  let out;
  try {
    out = await gemini({ system: SCORE_SYSTEM, contents: [{ role: 'user', parts: [{ text: transcript }] }], maxTokens: 1200, temperature: 0.3 });
  } catch (e) {
    console.error('[gemini:score] failed:', e.message);
    return fail(res, 502, 'Scoring is temporarily unavailable. Please try again.');
  }
  if (out._raw !== undefined && out.overallBand === undefined) return fail(res, 502, 'Scoring failed. Please try again.');
  const fc = band(out.fluencyCoherence), lr = band(out.lexicalResource), gra = band(out.grammaticalRange);
  const overall = band(out.overallBand ?? (fc + lr + gra) / 3);
  const scorecard = {
    overallBand: overall, fluencyCoherence: fc, lexicalResource: lr, grammaticalRange: gra,
    pronunciationNotes: String(out.pronunciationNotes || '').slice(0, 1200),
    actionableTips: (Array.isArray(out.actionableTips) ? out.actionableTips : []).map((t) => String(t).slice(0, 400)).slice(0, 8),
  };
  const { rows } = await pool.query(
    'INSERT INTO speaking_results (user_id, overall_band, scores, transcript) VALUES ($1,$2,$3,$4) RETURNING id, created_at',
    [req.user.id, overall, scorecard, JSON.stringify(history)]);
  await releaseLock(req.user.id, req.sid);
  res.json({ id: rows[0].id, createdAt: rows[0].created_at, ...scorecard });
}));

// ---------------------------------------------------------------- SSLCOMMERZ payments
const sslConfigured = () => CFG.ssl.storeId && CFG.ssl.storePass;

app.post('/api/payment/init', requireAuth, wrap(async (req, res) => {
  if (!sslConfigured()) return fail(res, 503, 'Payments are not configured yet. Please contact support.');
  const tranId = `IA${Date.now()}${crypto.randomBytes(4).toString('hex')}`.toUpperCase();
  const amount = CFG.price.toFixed(2);
  await pool.query('INSERT INTO payments (tran_id, user_id, amount, status) VALUES ($1,$2,$3,$4)', [tranId, req.user.id, amount, 'PENDING']);
  const body = new URLSearchParams({
    store_id: CFG.ssl.storeId, store_passwd: CFG.ssl.storePass,
    total_amount: amount, currency: 'BDT', tran_id: tranId,
    success_url: `${CFG.appUrl}/api/payment/success`, fail_url: `${CFG.appUrl}/api/payment/fail`,
    cancel_url: `${CFG.appUrl}/api/payment/cancel`, ipn_url: `${CFG.appUrl}/api/payment/ipn`,
    shipping_method: 'NO', product_name: `Unlimited AI Speaking Practice - ${CFG.days} Days`,
    product_category: 'Education', product_profile: 'non-physical-goods',
    cus_name: req.user.name, cus_email: req.user.email, cus_add1: 'Dhaka', cus_city: 'Dhaka',
    cus_country: 'Bangladesh', cus_phone: req.user.phone || '01700000000',
    value_a: String(req.user.id),
  });
  let data;
  try {
    const r = await fetch(`${SSL_BASE}/gwprocess/v4/api.php`, { method: 'POST', body, signal: AbortSignal.timeout(20000) });
    data = await r.json();
  } catch (e) {
    console.error('[ssl] session error:', e.message);
    await pool.query("UPDATE payments SET status = 'FAILED' WHERE tran_id = $1", [tranId]);
    return fail(res, 502, 'Could not reach the payment gateway. Please try again.');
  }
  if (data.status !== 'SUCCESS' || !data.GatewayPageURL) {
    console.error('[ssl] session rejected:', data.failedreason || JSON.stringify(data).slice(0, 300));
    await pool.query("UPDATE payments SET status = 'FAILED', raw = $2 WHERE tran_id = $1", [tranId, data]);
    return fail(res, 502, 'The payment gateway rejected the request. Please try again later.');
  }
  res.json({ tranId, gatewayUrl: data.GatewayPageURL, GatewayPageURL: data.GatewayPageURL });
}));

/** Verifies a transaction with SSLCOMMERZ's Order Validation API and credits the plan exactly once. */
async function validateAndActivate(valId, tranIdFromGateway) {
  if (!valId || !sslConfigured()) return { ok: false, reason: 'missing' };
  const url = `${SSL_BASE}/validator/api/validationserverAPI.php?` + new URLSearchParams({
    val_id: String(valId), store_id: CFG.ssl.storeId, store_passwd: CFG.ssl.storePass, format: 'json' });
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  const v = await r.json();
  const tranId = String(v.tran_id || tranIdFromGateway || '');
  if (!tranId) return { ok: false, reason: 'no_tran_id' };
  if (tranIdFromGateway && tranIdFromGateway !== tranId) return { ok: false, reason: 'tran_mismatch' };
  const statusOk = v.status === 'VALID' || v.status === 'VALIDATED';
  const paid = parseFloat(v.amount);
  const stored = (await pool.query('SELECT amount FROM payments WHERE tran_id = $1', [tranId])).rows[0];
  if (!stored) return { ok: false, reason: 'unknown_tran' };
  if (!statusOk || !(paid >= CFG.price) || !(paid >= Number(stored.amount)) || (v.currency_type && v.currency_type !== 'BDT')) {
    await pool.query("UPDATE payments SET status = CASE WHEN status = 'VALIDATED' THEN status ELSE $2 END, raw = $3 WHERE tran_id = $1",
      [tranId, statusOk ? 'AMOUNT_MISMATCH' : String(v.status || 'FAILED').slice(0, 20), v]);
    return { ok: false, reason: 'invalid' };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // The status guard makes this idempotent: a duplicate IPN matches zero rows and credits nothing.
    const upd = await client.query(
      `UPDATE payments SET status = 'VALIDATED', val_id = $2, bank_tran_id = $3, card_type = $4, raw = $5, validated_at = NOW()
       WHERE tran_id = $1 AND status <> 'VALIDATED' RETURNING user_id`,
      [tranId, String(valId), v.bank_tran_id || null, v.card_type || null, v]);
    if (upd.rowCount === 1) {
      await client.query(
        `UPDATE users SET subscription_expires_at = GREATEST(COALESCE(subscription_expires_at, NOW()), NOW()) + ($2 || ' days')::interval
         WHERE id = $1`, [upd.rows[0].user_id, String(CFG.days)]);
    }
    await client.query('COMMIT');
    return { ok: true, credited: upd.rowCount === 1 };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}

app.post('/api/payment/ipn', wrap(async (req, res) => {
  try {
    const r = await validateAndActivate(req.body.val_id, req.body.tran_id);
    console.log('[ssl] ipn', req.body.tran_id, JSON.stringify(r));
  } catch (e) { console.error('[ssl] ipn error:', e.message); return res.status(500).send('error'); }
  res.status(200).send('OK');
}));

// Browser redirects from the gateway. Activation is by validation (IPN, or the same check here as a safety net).
const redirectTo = (status) => wrap(async (req, res) => {
  if (status === 'success') {
    try { await validateAndActivate(req.body?.val_id, req.body?.tran_id); } catch (e) { console.error('[ssl] success-validate:', e.message); }
  } else if (req.body?.tran_id) {
    await pool.query("UPDATE payments SET status = $2 WHERE tran_id = $1 AND status = 'PENDING'",
      [String(req.body.tran_id), status === 'cancelled' ? 'CANCELLED' : 'FAILED']);
  }
  res.redirect(303, `/dashboard?payment=${status}`);
});
for (const [route, status] of [['success', 'success'], ['fail', 'failed'], ['cancel', 'cancelled']]) {
  app.post(`/api/payment/${route}`, redirectTo(status));
  app.get(`/api/payment/${route}`, (req, res) => res.redirect(303, `/dashboard?payment=${status}`));
}

// ---------------------------------------------------------------- static + errors
app.get('/health', wrap(async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
}));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: PROD ? '1h' : 0 }));
app.use('/api', (req, res) => fail(res, 404, 'Not found'));
app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'public', 'index.html')));
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return fail(res, 413, 'Audio clip too large.');
  console.error('[error]', err);
  if (res.headersSent) return next(err);
  fail(res, 500, 'Something went wrong. Please try again.');
});

// ---------------------------------------------------------------- boot
try {
  await initDb();
} catch (e) {
  console.error('FATAL: database unavailable:', e.message);
  process.exit(1);
}
const server = app.listen(CFG.port, '0.0.0.0', () => {
  console.log(`ieltsai.net listening on :${CFG.port} (ssl ${CFG.ssl.sandbox ? 'SANDBOX' : 'LIVE'})`);
});
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => server.close(() => pool.end().finally(() => process.exit(0))));
}
