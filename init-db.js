const { createClient } = require('@libsql/client');

async function main() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url || !authToken) {
    throw new Error('Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN');
  }

  const db = createClient({ url, authToken });

  const statements = [
    `CREATE TABLE IF NOT EXISTS faculties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    )`,
    `CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id INTEGER NOT NULL REFERENCES faculties(id),
      name TEXT NOT NULL,
      UNIQUE(faculty_id, name)
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      matric_or_staff_id TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('student', 'lecturer', 'hod', 'admin')),
      faculty_id INTEGER REFERENCES faculties(id),
      department_id INTEGER REFERENCES departments(id),
      device_id TEXT,
      pin_hash TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id)
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id),
      lecturer_id INTEGER NOT NULL REFERENCES users(id),
      pin TEXT NOT NULL,
      lat REAL,
      lng REAL,
      radius_m INTEGER DEFAULT 100,
      is_open INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES sessions(id),
      student_id INTEGER NOT NULL REFERENCES users(id),
      device_id TEXT,
      lat REAL,
      lng REAL,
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
    )`
  ];

  for (const sql of statements) {
    await db.execute(sql);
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
