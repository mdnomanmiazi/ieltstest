import pg from 'pg';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000,
});

pool.on('error', (err) => console.error('[db] idle client error:', err.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id                       SERIAL PRIMARY KEY,
  name                     VARCHAR(120) NOT NULL,
  email                    VARCHAR(255) NOT NULL UNIQUE,
  phone                    VARCHAR(32),
  password_hash            VARCHAR(255) NOT NULL,
  subscription_expires_at  TIMESTAMP,
  active_session_token     VARCHAR(128),
  active_session_seen_at   TIMESTAMP,
  demo_used                BOOLEAN NOT NULL DEFAULT FALSE,
  created_at               TIMESTAMP NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS active_session_seen_at TIMESTAMP;
ALTER TABLE users ADD COLUMN IF NOT EXISTS demo_used BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS payments (
  id            SERIAL PRIMARY KEY,
  tran_id       VARCHAR(64) NOT NULL UNIQUE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount        NUMERIC(10,2) NOT NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  val_id        VARCHAR(128),
  bank_tran_id  VARCHAR(128),
  card_type     VARCHAR(64),
  raw           JSONB,
  created_at    TIMESTAMP NOT NULL DEFAULT NOW(),
  validated_at  TIMESTAMP
);
CREATE INDEX IF NOT EXISTS payments_user_idx ON payments(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS speaking_results (
  id            SERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  overall_band  NUMERIC(3,1) NOT NULL,
  scores        JSONB NOT NULL,
  transcript    JSONB NOT NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS speaking_results_user_idx ON speaking_results(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_test_progress (
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  test_id          VARCHAR(200) NOT NULL,
  completed        BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at     TIMESTAMP,
  note             TEXT NOT NULL DEFAULT '',
  note_updated_at  TIMESTAMP,
  PRIMARY KEY (user_id, test_id)
);
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Creates all tables if missing. Retries so the app can boot while Postgres is still starting. */
export async function initDb(retries = 12) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query(SCHEMA);
      console.log('[db] schema ready');
      return;
    } catch (err) {
      console.error(`[db] init attempt ${attempt}/${retries} failed: ${err.message}`);
      if (attempt === retries) throw err;
      await sleep(Math.min(1000 * attempt, 5000));
    }
  }
}
