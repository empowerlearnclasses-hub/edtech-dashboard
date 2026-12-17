const { Pool, types } = require('pg');
const bcrypt = require('bcryptjs');

// Postgres returns BIGINT (used for COUNT(*)) and NUMERIC (used for fee/amount SUMs) as
// strings by default, to avoid precision loss outside JS's safe integer range. Every
// amount and count in this app is small enough that this isn't a real concern, and every
// existing call site already expects a plain JS number — so these are parsed as numbers
// globally, once, rather than needing an explicit cast on every COUNT(*)/SUM(...) query.
types.setTypeParser(20, (val) => parseInt(val, 10)); // BIGINT — e.g. COUNT(*)
types.setTypeParser(1700, (val) => parseFloat(val)); // NUMERIC — e.g. SUM(total_fee)

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env and set it to your Supabase connection string (or a local Postgres one for development).');
  process.exit(1);
}

// A recent pg-connection-string change made 'sslmode=require' (and 'prefer'/'verify-ca')
// behave as an alias for 'verify-full' — meaning if that query param is left in the
// connection string, it silently overrides the explicit ssl option below and does full
// certificate-chain verification, which fails against Supabase's cert. Stripping it out
// and controlling SSL purely through the explicit `ssl` option avoids that conflict.
let connectionString = process.env.DATABASE_URL;
try {
  const parsed = new URL(connectionString);
  parsed.searchParams.delete('sslmode');
  connectionString = parsed.toString();
} catch (e) { /* fall through and use the string as-is if it doesn't parse as a URL */ }

const isLocalDb = /localhost|127\.0\.0\.1/.test(connectionString);

const pool = new Pool({
  connectionString,
  // Supabase (and most hosted Postgres) requires SSL, but with a certificate chain that
  // Node doesn't automatically trust — this is the standard, documented way to connect.
  // A local Postgres instance skips this entirely.
  ssl: isLocalDb ? false : { rejectUnauthorized: false },
});

pool.on('error', (err) => {
  console.error('Unexpected Postgres pool error:', err.message);
});

// ---------- SCHEMA ----------
// This is the full, current-state schema — unlike the old SQLite version of this file,
// there's no incremental migration history to replay here, since a fresh Supabase project
// starts empty. Every table already matches the app's current feature set.
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','sales_staff','staff','faculty')),
  active INTEGER NOT NULL DEFAULT 1,
  designation TEXT,
  phone TEXT,
  email TEXT,
  perm_view_classes INTEGER NOT NULL DEFAULT 0,
  perm_edit_classes INTEGER NOT NULL DEFAULT 0,
  perm_view_joinees INTEGER NOT NULL DEFAULT 0,
  perm_edit_joinees INTEGER NOT NULL DEFAULT 0,
  perm_own_classes_only INTEGER NOT NULL DEFAULT 0,
  perm_export_joinees INTEGER NOT NULL DEFAULT 0,
  perm_view_students INTEGER NOT NULL DEFAULT 0,
  perm_edit_students INTEGER NOT NULL DEFAULT 0,
  perm_manage_fees INTEGER NOT NULL DEFAULT 0,
  perm_daily_updates INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS company_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  company_name TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  gstin TEXT,
  logo_path TEXT,
  qr_code_path TEXT,
  invoice_terms TEXT,
  receipt_terms TEXT,
  bank_account_name TEXT,
  bank_name TEXT,
  bank_account_number TEXT,
  bank_ifsc TEXT,
  bank_branch TEXT,
  upi_id TEXT,
  updated_at TEXT NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS classes (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  staff_id INTEGER REFERENCES users(id),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS students (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  place TEXT,
  notes TEXT,
  duplicate_reason TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS class_students (
  id SERIAL PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  fee_amount NUMERIC NOT NULL DEFAULT 0,
  paid_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(paid_status IN ('paid','part','unpaid')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE(class_id, student_id)
);

CREATE TABLE IF NOT EXISTS daily_updates (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  update_date TEXT NOT NULL,
  students_joined INTEGER NOT NULL DEFAULT 0 CHECK(students_joined >= 0),
  communicated INTEGER NOT NULL DEFAULT 0 CHECK(communicated >= 0),
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE(user_id, update_date)
);

CREATE TABLE IF NOT EXISTS fee_payments (
  id SERIAL PRIMARY KEY,
  class_student_id INTEGER NOT NULL REFERENCES class_students(id) ON DELETE CASCADE,
  amount NUMERIC NOT NULL CHECK(amount > 0),
  paid_on TEXT NOT NULL,
  note TEXT,
  recorded_by TEXT,
  created_at TEXT NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
);

CREATE INDEX IF NOT EXISTS idx_fee_payments_cs ON fee_payments(class_student_id);
CREATE INDEX IF NOT EXISTS idx_class_students_class ON class_students(class_id);
CREATE INDEX IF NOT EXISTS idx_class_students_student ON class_students(student_id);
`;

async function initSchema() {
  await pool.query(SCHEMA_SQL);

  // Databases created before the Staff Master existed need the new columns added.
  await pool.query(`
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS phone TEXT,
      ADD COLUMN IF NOT EXISTS email TEXT,
      ADD COLUMN IF NOT EXISTS perm_view_classes INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS perm_edit_classes INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS perm_view_joinees INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS perm_edit_joinees INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS perm_own_classes_only INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS perm_export_joinees INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS perm_view_students INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS perm_edit_students INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS perm_manage_fees INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS perm_daily_updates INTEGER NOT NULL DEFAULT 0
  `);

  await pool.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS duplicate_reason TEXT`);
  await pool.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS active INTEGER NOT NULL DEFAULT 1`);

  // One-time: earlier versions only had a Paid / Part / Unpaid label. Turn "Paid" into a payment of
  // the full fee; the label itself is no longer used (status is worked out from the payments).
  await pool.query(`
    INSERT INTO fee_payments (class_student_id, amount, paid_on, note, recorded_by)
    SELECT cs.id, cs.fee_amount, substr(cs.created_at, 1, 10), 'Carried over from earlier "Paid" status', 'system'
    FROM class_students cs
    WHERE cs.paid_status = 'paid' AND cs.fee_amount > 0
      AND NOT EXISTS (SELECT 1 FROM fee_payments p WHERE p.class_student_id = cs.id)`);
  await pool.query(`UPDATE class_students SET paid_status = 'unpaid' WHERE paid_status <> 'unpaid'`);

  // Earlier versions kept each class's people in a "joinees" table. Move them into the
  // Student Master (one student per phone number) and link them to their classes.
  const { rows: oldJoinees } = await pool.query(`SELECT to_regclass('public.joinees') AS t`);
  if (oldJoinees[0].t) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT * FROM joinees ORDER BY id');
      const byPhone = {};
      for (const j of rows) {
        const phone = (j.phone || '').trim();
        let sid = phone ? byPhone[phone] : null;
        if (!sid) {
          const r = await client.query('INSERT INTO students (name, phone, email, place) VALUES ($1,$2,$3,$4) RETURNING id',
            [j.name, phone || null, j.email, j.place]);
          sid = r.rows[0].id;
          if (phone) byPhone[phone] = sid;
        }
        await client.query(`INSERT INTO class_students (class_id, student_id, fee_amount, paid_status, notes)
          VALUES ($1,$2,$3,$4,$5) ON CONFLICT (class_id, student_id) DO NOTHING`,
          [j.class_id, sid, j.fee_amount, j.paid_status, j.notes]);
      }
      await client.query('DROP TABLE joinees');
      await client.query('COMMIT');
      console.log('Moved ' + rows.length + ' joinee(s) into the Student Master.');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  const { rows: adminRows } = await pool.query(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`);
  if (adminRows.length === 0) {
    const hash = bcrypt.hashSync('admin123', 10);
    await pool.query(`
      INSERT INTO users (username, password, name, role, designation)
      VALUES ($1, $2, $3, 'admin', 'Administrator')
    `, ['admin', hash, 'Administrator']);
    console.log('Seeded default admin user -> username: admin | password: admin123 (please change this after first login)');
  }

  const { rows: settingsRows } = await pool.query(`SELECT id FROM company_settings WHERE id = 1`);
  if (settingsRows.length === 0) {
    await pool.query(`INSERT INTO company_settings (id, company_name) VALUES (1, $1)`, ['Your Institution Name']);
  }

  console.log('Database schema ready.');
}

// ---------- better-sqlite3-compatible async shim ----------
// The rest of this app was written against better-sqlite3's synchronous
// db.prepare(sql).get/all/run(...params) shape. Rather than reshape every single query
// call site across the whole app, this shim keeps that exact calling convention — the
// only change needed elsewhere is adding `await` and marking the surrounding function
// `async`. It transparently handles:
//   - '?' positional placeholders -> Postgres's '$1, $2, ...'
//   - '@name' named placeholders (used by a few dynamically-built queries) -> positional,
//     reusing the same $N everywhere a name repeats, matching better-sqlite3's behavior
//   - auto-appending RETURNING id to bare INSERT statements, so `.lastInsertRowid` keeps
//     working without touching every INSERT call site (every table's primary key is `id`)
function toPositionalNamed(sql, namedParams) {
  const values = [];
  const seen = {};
  const text = sql.replace(/@(\w+)/g, (match, name) => {
    if (!(name in seen)) {
      values.push(namedParams ? namedParams[name] : undefined);
      seen[name] = values.length;
    }
    return '$' + seen[name];
  });
  return { text, values };
}
function toPositionalQmark(sql, params) {
  let i = 0;
  const text = sql.replace(/\?/g, () => '$' + (++i));
  return { text, values: params };
}
function withReturningId(sql) {
  const trimmed = sql.trim();
  if (/^INSERT\s+INTO/i.test(trimmed) && !/RETURNING/i.test(trimmed)) {
    return trimmed.replace(/;\s*$/, '') + ' RETURNING id';
  }
  return sql;
}
function buildQuery(sql, args, forRun) {
  const raw = forRun ? withReturningId(sql) : sql;
  // Decided by how the caller invoked it, not by whether the SQL text happens to still
  // contain '@name' placeholders right now — a dynamically-built WHERE clause can end up
  // with zero conditions on a given call even though the caller always passes an object.
  const isNamedStyle = args.length === 1 && args[0] !== null && typeof args[0] === 'object' && !Array.isArray(args[0]);
  return isNamedStyle
    ? toPositionalNamed(raw, args[0])
    : toPositionalQmark(raw, args);
}

function prepare(sql) {
  return {
    async get(...args) {
      const { text, values } = buildQuery(sql, args, false);
      const { rows } = await pool.query(text, values);
      return rows[0];
    },
    async all(...args) {
      const { text, values } = buildQuery(sql, args, false);
      const { rows } = await pool.query(text, values);
      return rows;
    },
    async run(...args) {
      const { text, values } = buildQuery(sql, args, true);
      const result = await pool.query(text, values);
      return {
        changes: result.rowCount,
        lastInsertRowid: result.rows && result.rows[0] ? result.rows[0].id : undefined,
      };
    },
  };
}

module.exports = { pool, initSchema, prepare };
