const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dbPath = path.join(__dirname, 'attendance.db');
const db = new DatabaseSync(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reg_no TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT 'Data Science'
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reg_no TEXT NOT NULL,
    full_name TEXT NOT NULL,
    course TEXT NOT NULL,
    session_type TEXT NOT NULL,
    attendance_date TEXT NOT NULL,
    signed_in_time TEXT NOT NULL,
    UNIQUE(reg_no, course, session_type, attendance_date)
  );
`);

const sampleStudents = [
  ['2026100001AA', 'Adebayo Oluwaseun', 'Data Science'],
  ['2026100002BA', 'Chidinma Okafor', 'Data Science'],
  ['2026100003CA', 'Ibrahim Musa', 'Data Science'],
  ['2026100004DA', 'Folake Adeyemi', 'Data Science'],
  ['2026100005EA', 'Tunde Balogun', 'Data Science'],
];

const insertStudent = db.prepare(`
  INSERT OR IGNORE INTO students (reg_no, full_name, department)
  VALUES (?, ?, ?)
`);

db.exec('BEGIN');
try {
  for (const student of sampleStudents) {
    insertStudent.run(...student);
  }
  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}

console.log('Database initialized and sample FUTES Data Science students seeded.');
db.close();