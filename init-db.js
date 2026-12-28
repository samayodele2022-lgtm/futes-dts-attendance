const { createClient } = require('@libsql/client');

async function columnExists(db, table, column) {
  const res = await db.execute(`PRAGMA table_info(${table})`);
  return res.rows.some((r) => r.name === column);
}

async function main() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url || !authToken) {
    throw new Error('Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN');
  }

  const db = createClient({ url, authToken });
  await db.execute('PRAGMA foreign_keys = ON');

  const baseTables = [
    `CREATE TABLE IF NOT EXISTS faculties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT,
      name TEXT NOT NULL UNIQUE
    )`,
    `CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id INTEGER NOT NULL REFERENCES faculties(id) ON DELETE RESTRICT,
      code TEXT,
      name TEXT NOT NULL,
      UNIQUE(faculty_id, name)
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      matric_or_staff_id TEXT NOT NULL UNIQUE,
      email TEXT UNIQUE,
      password_hash TEXT,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('student', 'lecturer', 'hod', 'admin')),
      faculty_id INTEGER REFERENCES faculties(id),
      department_id INTEGER REFERENCES departments(id),
      level INTEGER CHECK(level IN (100, 200, 300, 400, 500, 600, 700)),
      device_id TEXT,
      pin_hash TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      title TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
      level INTEGER NOT NULL DEFAULT 100 CHECK(level IN (100, 200, 300, 400, 500, 600, 700)),
      is_shared INTEGER NOT NULL DEFAULT 0,
      UNIQUE(code, level)
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
      lecturer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      session_type TEXT NOT NULL DEFAULT 'Lecture',
      pin TEXT NOT NULL,
      pin_hash TEXT,
      lat REAL,
      lng REAL,
      radius_m INTEGER DEFAULT 100,
      is_open INTEGER DEFAULT 1,
      expires_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      device_id TEXT,
      lat REAL,
      lng REAL,
      accuracy_m REAL,
      checked_in_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(session_id, student_id)
    )`,
    `CREATE TABLE IF NOT EXISTS security_flags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      session_id INTEGER REFERENCES sessions(id),
      reason TEXT NOT NULL,
      details TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS student_courses (
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (student_id, course_id)
    )`
  ];

  for (const sql of baseTables) {
    await db.execute(sql);
  }

  // Safely add new columns to existing tables
  const migrations = [
    ['faculties', 'code', 'ALTER TABLE faculties ADD COLUMN code TEXT'],
    ['departments', 'code', 'ALTER TABLE departments ADD COLUMN code TEXT'],
    ['users', 'email', 'ALTER TABLE users ADD COLUMN email TEXT'],
    ['users', 'password_hash', 'ALTER TABLE users ADD COLUMN password_hash TEXT'],
    ['users', 'level', 'ALTER TABLE users ADD COLUMN level INTEGER CHECK(level IN (100, 200, 300, 400, 500, 600, 700))'],
    ['users', 'created_at', 'ALTER TABLE users ADD COLUMN created_at TEXT DEFAULT CURRENT_TIMESTAMP'],
    ['courses', 'level', 'ALTER TABLE courses ADD COLUMN level INTEGER NOT NULL DEFAULT 100 CHECK(level IN (100, 200, 300, 400, 500, 600, 700))'],
    ['courses', 'is_shared', 'ALTER TABLE courses ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0'],
    ['sessions', 'session_type', "ALTER TABLE sessions ADD COLUMN session_type TEXT NOT NULL DEFAULT 'Lecture'"],
    ['sessions', 'pin_hash', 'ALTER TABLE sessions ADD COLUMN pin_hash TEXT'],
    ['sessions', 'expires_at', 'ALTER TABLE sessions ADD COLUMN expires_at TEXT'],
    ['attendance', 'accuracy_m', 'ALTER TABLE attendance ADD COLUMN accuracy_m REAL']
  ];

  for (const [table, col, sql] of migrations) {
    if (!(await columnExists(db, table, col))) {
      try {
        await db.execute(sql);
        console.log(`Added column ${table}.${col}`);
      } catch (err) {
        console.log(`Skipping column ${table}.${col}: ${err.message}`);
      }
    }
  }

  const safeIndexes = [
    { table: 'faculties', col: 'code', sql: 'CREATE UNIQUE INDEX IF NOT EXISTS idx_faculties_code ON faculties(code)' },
    { table: 'departments', col: 'code', sql: 'CREATE UNIQUE INDEX IF NOT EXISTS idx_departments_faculty_code ON departments(faculty_id, code)' },
    { table: 'departments', col: 'faculty_id', sql: 'CREATE INDEX IF NOT EXISTS idx_departments_faculty ON departments(faculty_id)' },
    { table: 'users', col: 'email', sql: 'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email)' },
    { table: 'users', col: 'level', sql: 'CREATE INDEX IF NOT EXISTS idx_users_dept_level ON users(department_id, level)' },
    { table: 'courses', col: 'level', sql: 'CREATE INDEX IF NOT EXISTS idx_courses_dept_level ON courses(department_id, level)' },
    { table: 'sessions', col: 'is_open', sql: 'CREATE INDEX IF NOT EXISTS idx_sessions_course_open ON sessions(course_id, is_open)' },
    { table: 'attendance', col: 'session_id', sql: 'CREATE INDEX IF NOT EXISTS idx_attendance_session ON attendance(session_id)' }
  ];

  for (const idx of safeIndexes) {
    if (await columnExists(db, idx.table, idx.col)) {
      try {
        await db.execute(idx.sql);
      } catch (err) {
        console.log(`Skipping index on ${idx.table}.${idx.col}: ${err.message}`);
      }
    } else {
      console.log(`Skipping index on ${idx.table}.${idx.col} (column missing)`);
    }
  }

  const tables = await db.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  );
  console.log('Tables:', tables.rows.map((r) => r.name));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
