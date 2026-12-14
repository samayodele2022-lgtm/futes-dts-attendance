const path = require('path');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const PDFDocument = require('pdfkit');

const app = express();
const PORT = process.env.PORT || 3000;
const REQUIRED_CLASS_PIN = process.env.CLASS_PIN
  ? String(process.env.CLASS_PIN).trim()
  : String(Math.floor(1000 + Math.random() * 9000));

const dbFilePath = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(__dirname, 'attendance.db');

const db = new DatabaseSync(dbFilePath);

db.exec(`
  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reg_no TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT 'Data Science',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reg_no TEXT NOT NULL,
    full_name TEXT NOT NULL,
    course TEXT NOT NULL,
    session_type TEXT NOT NULL,
    attendance_date TEXT NOT NULL,
    signed_in_time TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(reg_no, course, session_type, attendance_date)
  );
`);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function getTodayDateString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getCurrentTimeString() {
  return new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

function csvEscape(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function getTodayRecords(courseFilter = '') {
  const today = getTodayDateString();
  const cleanCourse = String(courseFilter || '').trim();

  const records = cleanCourse
    ? db
        .prepare(
          `SELECT reg_no, full_name, course, session_type, attendance_date, signed_in_time
           FROM attendance
           WHERE attendance_date = ? AND course = ?
           ORDER BY id ASC`
        )
        .all(today, cleanCourse)
    : db
        .prepare(
          `SELECT reg_no, full_name, course, session_type, attendance_date, signed_in_time
           FROM attendance
           WHERE attendance_date = ?
           ORDER BY id ASC`
        )
        .all(today);

  const safeSlug = cleanCourse
    ? `-${cleanCourse.split(' - ')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    : '';

  return { today, cleanCourse, records, safeSlug };
}

app.get('/api/config', (req, res) => {
  res.json({
    pinRequired: Boolean(REQUIRED_CLASS_PIN),
  });
});

app.get('/api/students/:regNo', (req, res) => {
  const cleanRegNo = String(req.params.regNo || '').trim().toUpperCase();
  if (!cleanRegNo) {
    return res.status(400).json({ found: false, error: 'Reg/Matric number is required.' });
  }

  const student = db
    .prepare('SELECT reg_no, full_name, department FROM students WHERE UPPER(reg_no) = ?')
    .get(cleanRegNo);

  if (!student) {
    return res.status(404).json({ found: false, error: 'Student not found on roster.' });
  }

  return res.json({ found: true, student });
});

app.post('/api/students', (req, res) => {
  const cleanRegNo = String(req.body.regNo || '').trim().toUpperCase();
  const cleanName = String(req.body.fullName || '').trim();
  const cleanDept = String(req.body.department || 'Data Science').trim() || 'Data Science';

  if (!cleanRegNo || !cleanName) {
    return res.status(400).json({ error: 'Reg/Matric number and full name are required.' });
  }

  const existing = db
    .prepare('SELECT reg_no, full_name, department FROM students WHERE UPPER(reg_no) = ?')
    .get(cleanRegNo);

  if (existing) {
    if (existing.full_name.trim().toLowerCase() !== cleanName.toLowerCase()) {
      return res.status(409).json({
        error: `Reg/Matric ${cleanRegNo} is already registered to another student.`,
      });
    }

    return res.json({
      message: `Welcome back, ${existing.full_name}!`,
      student: existing,
    });
  }

  const nowIso = new Date().toISOString();
  db.prepare(
    'INSERT INTO students (reg_no, full_name, department, created_at) VALUES (?, ?, ?, ?)'
  ).run(cleanRegNo, cleanName, cleanDept, nowIso);

  return res.status(201).json({
    message: `Enrolled ${cleanName} (${cleanRegNo}) successfully.`,
    student: {
      reg_no: cleanRegNo,
      full_name: cleanName,
      department: cleanDept,
    },
  });
});

app.post('/api/attendance', (req, res) => {
  if (REQUIRED_CLASS_PIN) {
    const providedPin = String(req.body.classPin || '').trim();
    if (providedPin !== REQUIRED_CLASS_PIN) {
      return res.status(401).json({
        error: 'Invalid or missing class PIN for this session.',
      });
    }
  }

  const cleanRegNo = String(req.body.regNo || '').trim().toUpperCase();
  const cleanName = String(req.body.fullName || '').trim();
  const cleanCourse = String(req.body.course || '').trim();
  const cleanSession = String(req.body.sessionType || '').trim();
  const confirmed = Boolean(req.body.confirmed);

  if (!cleanRegNo || !cleanName || !cleanCourse || !cleanSession) {
    return res.status(400).json({
      error: 'Please complete Reg/Matric number, Full Name, Course, and Session Type.',
    });
  }

  if (!confirmed) {
    return res.status(400).json({
      error: 'Please confirm that you are physically present in class.',
    });
  }

  const existingStudent = db
    .prepare('SELECT reg_no, full_name, department FROM students WHERE UPPER(reg_no) = ?')
    .get(cleanRegNo);

  if (
    existingStudent &&
    existingStudent.full_name.trim().toLowerCase() !== cleanName.toLowerCase()
  ) {
    return res.status(403).json({
      error: `Reg/Matric ${cleanRegNo} is already enrolled under another name. Use "Change / Re-enroll" or contact the class rep.`,
    });
  }

  const attendanceDate = getTodayDateString();
  const signedInTime = getCurrentTimeString();
  const nowIso = new Date().toISOString();

  try {
    db.prepare(
      `INSERT INTO attendance (
        reg_no, full_name, course, session_type, attendance_date, signed_in_time, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(cleanRegNo, cleanName, cleanCourse, cleanSession, attendanceDate, signedInTime, nowIso);

    return res.status(201).json({
      message: `Attendance marked for ${cleanName} (${cleanCourse}).`,
    });
  } catch (err) {
    if (String(err?.message || '').includes('UNIQUE constraint failed')) {
      return res.status(409).json({
        error: `${cleanRegNo} has already signed in for ${cleanCourse} (${cleanSession}) today.`,
      });
    }
    console.error('Attendance insert error:', err);
    return res.status(500).json({ error: 'Database error while saving attendance.' });
  }
});

app.get('/api/attendance/today', (req, res) => {
  const { today, records } = getTodayRecords(req.query.course);
  const newestFirst = [...records].reverse();

  return res.json({
    date: today,
    count: newestFirst.length,
    records: newestFirst,
  });
});

app.get('/api/attendance/export', (req, res) => {
  const { today, records, safeSlug } = getTodayRecords(req.query.course);

  const headers = ['Reg / Matric No.', 'Full Name', 'Course', 'Session Type', 'Date', 'Time'];
  const lines = [
    headers.map(csvEscape).join(','),
    ...records.map((row) =>
      [
        row.reg_no,
        row.full_name,
        row.course,
        row.session_type,
        row.attendance_date,
        row.signed_in_time,
      ]
        .map(csvEscape)
        .join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="futes-dts-attendance-${today}${safeSlug}.csv"`
  );
  return res.send(lines.join('\r\n'));
});

app.get('/api/attendance/pdf', (req, res) => {
  const { today, cleanCourse, records, safeSlug } = getTodayRecords(req.query.course);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="futes-dts-attendance-${today}${safeSlug}.pdf"`
  );

  const doc = new PDFDocument({ margin: 40, size: 'A4' });
  doc.pipe(res);

  doc.fontSize(15).fillColor('#0f172a').text('FUTES DTS Class Attendance Report', {
    align: 'left',
  });
  doc.moveDown(0.3);
  doc
    .fontSize(10)
    .fillColor('#475569')
    .text(
      `Department of Data Science • Date: ${today}${
        cleanCourse ? ` • Course: ${cleanCourse}` : ' • All Courses'
      } • Total Signed In: ${records.length}`
    );

  doc.moveDown(1);
  doc.fillColor('#0f172a').fontSize(9.5);

  if (records.length === 0) {
    doc.text('No attendance records recorded for this selection today.');
  } else {
    records.forEach((row, index) => {
      doc.text(
        `${index + 1}. ${row.reg_no}  |  ${row.full_name}  |  ${row.course}  |  ${row.session_type}  |  ${row.signed_in_time}`
      );
      doc.moveDown(0.35);
    });
  }

  doc.end();
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`FUTES DTS Attendance server running on http://localhost:${PORT}`);
  console.log(`Using database at: ${dbFilePath}`);
  console.log(`Class PIN protection is ACTIVE (PIN: ${REQUIRED_CLASS_PIN})`);
});