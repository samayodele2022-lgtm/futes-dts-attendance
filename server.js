const path = require('path');
const express = require('express');
const PDFDocument = require('pdfkit');
const { queryAll, queryOne, runQuery } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const REQUIRED_CLASS_PIN = process.env.CLASS_PIN
  ? String(process.env.CLASS_PIN).trim()
  : String(Math.floor(1000 + Math.random() * 9000));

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

function groupAttendanceByCourse(records = []) {
  const groups = new Map();
  for (const row of records) {
    const courseKey = String(row.course || 'Uncategorized Course').trim() || 'Uncategorized Course';
    if (!groups.has(courseKey)) {
      groups.set(courseKey, []);
    }
    groups.get(courseKey).push(row);
  }
  return Array.from(groups.entries()).map(([course, items]) => ({
    course,
    items,
  }));
}

async function getTodayRecords(courseFilter = '') {
  const today = getTodayDateString();
  const cleanCourse = String(courseFilter || '').trim();

  const records = cleanCourse
    ? await queryAll(
        `SELECT reg_no, full_name, course, session_type, attendance_date, signed_in_time
         FROM attendance
         WHERE attendance_date = ? AND course = ?
         ORDER BY id ASC`,
        [today, cleanCourse]
      )
    : await queryAll(
        `SELECT reg_no, full_name, course, session_type, attendance_date, signed_in_time
         FROM attendance
         WHERE attendance_date = ?
         ORDER BY id ASC`,
        [today]
      );

  const safeSlug = cleanCourse
    ? `-${cleanCourse.split(' - ')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    : '';

  return { today, cleanCourse, records, safeSlug };
}

async function ensureTables() {
  await runQuery(`
    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reg_no TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT 'Data Science',
      created_at TEXT NOT NULL
    )
  `);

  await runQuery(`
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
    )
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS student_courses (
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (student_id, course_id)
    )
  `);
}

app.get('/api/config', (req, res) => {
  res.json({
    pinRequired: Boolean(REQUIRED_CLASS_PIN),
  });
});

app.get('/api/students/:regNo', async (req, res) => {
  try {
    const cleanRegNo = String(req.params.regNo || '').trim().toUpperCase();
    if (!cleanRegNo) {
      return res.status(400).json({ found: false, error: 'Reg/Matric number is required.' });
    }

    const student = await queryOne(
      'SELECT reg_no, full_name, department FROM students WHERE UPPER(reg_no) = ?',
      [cleanRegNo]
    );

    if (student) {
      return res.json({ found: true, student });
    }

    const userRecord = await queryOne(
      `SELECT u.matric_or_staff_id AS reg_no, u.full_name, COALESCE(d.name, 'Student') AS department
       FROM users u
       LEFT JOIN departments d ON d.id = u.department_id
       WHERE UPPER(u.matric_or_staff_id) = ?`,
      [cleanRegNo]
    );

    if (!userRecord) {
      return res.status(404).json({ found: false, error: 'Student not found on roster.' });
    }

    return res.json({ found: true, student: userRecord });
  } catch (err) {
    console.error('Student lookup error:', err);
    return res.status(500).json({ found: false, error: 'Database error while looking up student.' });
  }
});

app.post('/api/students', async (req, res) => {
  try {
    const cleanRegNo = String(req.body?.regNo || '').trim().toUpperCase();
    const cleanName = String(req.body?.fullName || '').trim();
    const cleanDept = String(req.body?.department || 'Data Science').trim() || 'Data Science';

    if (!cleanRegNo || !cleanName) {
      return res.status(400).json({ error: 'Reg/Matric number and full name are required.' });
    }

    const existing = await queryOne(
      'SELECT reg_no, full_name, department FROM students WHERE UPPER(reg_no) = ?',
      [cleanRegNo]
    );

    if (existing) {
      if (String(existing.full_name).trim().toLowerCase() !== cleanName.toLowerCase()) {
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
    const result = await runQuery(
      'INSERT INTO students (reg_no, full_name, department, created_at) VALUES (?, ?, ?, ?)',
      [cleanRegNo, cleanName, cleanDept, nowIso]
    );

    return res.status(201).json({
      message: `Enrolled ${cleanName} (${cleanRegNo}) successfully.`,
      student: {
        id: result.lastInsertRowid != null ? Number(result.lastInsertRowid) : undefined,
        reg_no: cleanRegNo,
        full_name: cleanName,
        department: cleanDept,
      },
    });
  } catch (err) {
    console.error('Student create error:', err);
    return res.status(500).json({ error: 'Database error while enrolling student.' });
  }
});

app.get('/api/faculties', async (req, res) => {
  try {
    const rows = await queryAll(
      'SELECT id, code, name FROM faculties ORDER BY name ASC'
    );
    return res.json({ faculties: rows });
  } catch (err) {
    console.error('Faculties fetch error:', err);
    return res.status(500).json({ error: 'Database error while loading faculties.' });
  }
});

app.get('/api/departments', async (req, res) => {
  try {
    const facultyId = Number(req.query.faculty_id);
    const rows = facultyId
      ? await queryAll(
          'SELECT id, faculty_id, code, name FROM departments WHERE faculty_id = ? ORDER BY name ASC',
          [facultyId]
        )
      : await queryAll(
          'SELECT id, faculty_id, code, name FROM departments ORDER BY name ASC'
        );
    return res.json({ departments: rows });
  } catch (err) {
    console.error('Departments fetch error:', err);
    return res.status(500).json({ error: 'Database error while loading departments.' });
  }
});

app.get('/api/courses', async (req, res) => {
  try {
    const departmentId = Number(req.query.department_id);
    const level = Number(req.query.level);

    let sql = `
      SELECT c.id, c.code, c.title, c.level, c.is_shared, c.department_id, d.name AS department_name
      FROM courses c
      LEFT JOIN departments d ON d.id = c.department_id
      WHERE 1=1
    `;
    const params = [];

    if (departmentId && level) {
      sql += ' AND (c.department_id = ? OR c.is_shared = 1) AND c.level = ?';
      params.push(departmentId, level);
    } else if (departmentId) {
      sql += ' AND (c.department_id = ? OR c.is_shared = 1)';
      params.push(departmentId);
    } else if (level) {
      sql += ' AND c.level = ?';
      params.push(level);
    }

    sql += ' ORDER BY c.is_shared DESC, c.code ASC';
    const rows = await queryAll(sql, params);
    return res.json({ courses: rows });
  } catch (err) {
    console.error('Courses fetch error:', err);
    return res.status(500).json({ error: 'Database error while loading courses.' });
  }
});

app.get('/api/students/:regNo/courses', async (req, res) => {
  try {
    const cleanRegNo = String(req.params.regNo || '').trim().toUpperCase();
    const student = await queryOne(
      'SELECT id FROM users WHERE UPPER(matric_or_staff_id) = ?',
      [cleanRegNo]
    );
    if (!student) {
      return res.json({ courseIds: [] });
    }

    const rows = await queryAll(
      'SELECT course_id FROM student_courses WHERE student_id = ?',
      [student.id]
    );
    return res.json({ courseIds: rows.map((r) => r.course_id) });
  } catch (err) {
    console.error('Student courses fetch error:', err);
    return res.status(500).json({ error: 'Database error while loading saved courses.' });
  }
});

app.put('/api/students/:regNo/courses', async (req, res) => {
  try {
    const cleanRegNo = String(req.params.regNo || '').trim().toUpperCase();
    const fullName = String(req.body?.fullName || '').trim() || cleanRegNo;
    const facultyId = req.body?.facultyId ? Number(req.body.facultyId) : null;
    const departmentId = req.body?.departmentId ? Number(req.body.departmentId) : null;
    const level = req.body?.level ? Number(req.body.level) : null;
    const courseIds = Array.isArray(req.body?.courseIds)
      ? [...new Set(req.body.courseIds.map(Number).filter(Boolean))]
      : [];

    if (!cleanRegNo) {
      return res.status(400).json({ error: 'Reg/Matric number is required.' });
    }

    await runQuery(
      `INSERT INTO users (matric_or_staff_id, full_name, role, faculty_id, department_id, level)
       VALUES (?, ?, 'student', ?, ?, ?)
       ON CONFLICT(matric_or_staff_id) DO UPDATE SET
         full_name = excluded.full_name,
         faculty_id = COALESCE(excluded.faculty_id, users.faculty_id),
         department_id = COALESCE(excluded.department_id, users.department_id),
         level = COALESCE(excluded.level, users.level)`,
      [cleanRegNo, fullName, facultyId, departmentId, level]
    );

    const userRow = await queryOne(
      'SELECT id FROM users WHERE UPPER(matric_or_staff_id) = ?',
      [cleanRegNo]
    );

    if (!userRow) {
      return res.status(500).json({ error: 'Could not resolve user profile after saving.' });
    }

    await runQuery('DELETE FROM student_courses WHERE student_id = ?', [userRow.id]);

    for (const courseId of courseIds) {
      await runQuery(
        'INSERT OR IGNORE INTO student_courses (student_id, course_id) VALUES (?, ?)',
        [userRow.id, courseId]
      );
    }

    return res.json({ saved: true, count: courseIds.length });
  } catch (err) {
    console.error('Student courses save error:', err);
    return res.status(500).json({ error: 'Database error while saving courses.' });
  }
});

app.post('/api/attendance', async (req, res) => {
  if (REQUIRED_CLASS_PIN) {
    const providedPin = String(req.body?.classPin || '').trim();
    if (providedPin !== REQUIRED_CLASS_PIN) {
      return res.status(401).json({
        error: 'Invalid or missing class PIN for this session.',
      });
    }
  }

  const cleanRegNo = String(req.body?.regNo || '').trim().toUpperCase();
  const cleanName = String(req.body?.fullName || '').trim();
  const cleanCourse = String(req.body?.course || '').trim();
  const cleanSession = String(req.body?.sessionType || '').trim();
  const confirmed = Boolean(req.body?.confirmed);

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

  try {
    const existingStudent = await queryOne(
      'SELECT reg_no, full_name, department FROM students WHERE UPPER(reg_no) = ?',
      [cleanRegNo]
    );
    const existingUser = existingStudent
      ? null
      : await queryOne(
          'SELECT matric_or_staff_id AS reg_no, full_name FROM users WHERE UPPER(matric_or_staff_id) = ?',
          [cleanRegNo]
        );
    const rosterRecord = existingStudent || existingUser;

    if (
      rosterRecord &&
      String(rosterRecord.full_name).trim().toLowerCase() !== cleanName.toLowerCase()
    ) {
      return res.status(403).json({
        error: `Reg/Matric ${cleanRegNo} is already enrolled under another name. Use "Change / Re-enroll" or contact the class rep.`,
      });
    }

    const attendanceDate = getTodayDateString();
    const signedInTime = getCurrentTimeString();
    const nowIso = new Date().toISOString();

    await runQuery(
      `INSERT INTO attendance (
        reg_no, full_name, course, session_type, attendance_date, signed_in_time, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [cleanRegNo, cleanName, cleanCourse, cleanSession, attendanceDate, signedInTime, nowIso]
    );

    return res.status(201).json({
      message: `Attendance marked for ${cleanName} (${cleanCourse}).`,
    });
  } catch (err) {
    const message = String(err?.message || '');
    if (message.includes('UNIQUE constraint failed') || message.includes('SQLITE_CONSTRAINT')) {
      return res.status(409).json({
        error: `${cleanRegNo} has already signed in for ${cleanCourse} (${cleanSession}) today.`,
      });
    }
    console.error('Attendance insert error:', err);
    return res.status(500).json({ error: 'Database error while saving attendance.' });
  }
});

app.get('/api/attendance/today', async (req, res) => {
  try {
    const { today, records } = await getTodayRecords(req.query.course);
    const newestFirst = [...records].reverse();

    return res.json({
      date: today,
      count: newestFirst.length,
      records: newestFirst,
    });
  } catch (err) {
    console.error('Fetch today attendance error:', err);
    return res.status(500).json({ error: 'Database error while loading attendance.' });
  }
});

app.get('/api/attendance/stats', async (req, res) => {
  try {
    const today = getTodayDateString();
    const cleanCourse = String(req.query.course || '').trim();
    const cleanSession = String(req.query.session || '').trim();
    const params = [today];
    let filterClause = '';

    if (cleanCourse) {
      filterClause += ' AND course = ?';
      params.push(cleanCourse);
    }

    if (cleanSession) {
      filterClause += ' AND session_type = ?';
      params.push(cleanSession);
    }

    const totals = await queryOne(
      `SELECT
         COUNT(*) AS total_checkins,
         COUNT(DISTINCT reg_no) AS unique_students,
         COUNT(DISTINCT course) AS courses_active
       FROM attendance
       WHERE attendance_date = ?${filterClause}`,
      params
    );

    const rosterCountRow = await queryOne('SELECT COUNT(*) AS roster_total FROM students');
    const rosterTotal = Number(rosterCountRow?.roster_total || 0);

    const byCourseRaw = await queryAll(
      `SELECT
         course,
         COUNT(*) AS checkins,
         COUNT(DISTINCT reg_no) AS unique_students
       FROM attendance
       WHERE attendance_date = ?${filterClause}
       GROUP BY course
       ORDER BY checkins DESC, course ASC`,
      params
    );

    const totalCheckins = Number(totals?.total_checkins || 0);
    const uniqueStudents = Number(totals?.unique_students || 0);
    const coursesActive = Number(totals?.courses_active || 0);

    const byCourse = byCourseRaw.map((item) => {
      const checkins = Number(item.checkins || 0);
      const students = Number(item.unique_students || 0);
      const sharePct =
        totalCheckins > 0 ? Math.round((checkins / totalCheckins) * 100) : 0;
      const turnoutPct =
        rosterTotal > 0 ? Math.min(100, Math.round((students / rosterTotal) * 100)) : sharePct;

      return {
        ...item,
        checkins,
        unique_students: students,
        share_pct: sharePct,
        turnout_pct: turnoutPct,
      };
    });

    const bySession = await queryAll(
      `SELECT
         session_type,
         COUNT(*) AS checkins
       FROM attendance
       WHERE attendance_date = ?${filterClause}
       GROUP BY session_type
       ORDER BY checkins DESC`,
      params
    );

    const topStudentsRaw = await queryAll(
      `SELECT
         reg_no,
         MAX(full_name) AS full_name,
         COUNT(*) AS sessions_attended
       FROM attendance
       WHERE attendance_date = ?${filterClause}
       GROUP BY reg_no
       ORDER BY sessions_attended DESC, full_name ASC
       LIMIT 10`,
      params
    );

    const denominatorCourses = Math.max(1, coursesActive);
    const topStudents = topStudentsRaw.map((stu) => {
      const sessions = Number(stu.sessions_attended || 0);
      const ratePct = Math.min(100, Math.round((sessions / denominatorCourses) * 100));
      return {
        ...stu,
        sessions_attended: sessions,
        rate_pct: ratePct,
      };
    });

    const overallRatePct =
      rosterTotal > 0
        ? Math.min(100, Math.round((uniqueStudents / rosterTotal) * 100))
        : totalCheckins > 0
          ? 100
          : 0;

    return res.json({
      date: today,
      course: cleanCourse || null,
      session: cleanSession || null,
      totals: {
        totalCheckins,
        uniqueStudents,
        coursesActive,
        rosterTotal,
        overallRatePct,
      },
      byCourse,
      bySession,
      topStudents,
    });
  } catch (err) {
    console.error('Attendance stats error:', err);
    return res.status(500).json({ error: 'Database error while loading stats.' });
  }
});

app.get('/api/attendance/export', async (req, res) => {
  try {
    const { today, records, safeSlug } = await getTodayRecords(req.query.course);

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
  } catch (err) {
    console.error('CSV export error:', err);
    return res.status(500).json({ error: 'Database error while exporting CSV.' });
  }
});

app.get('/api/attendance/pdf', async (req, res) => {
  try {
    const { today, cleanCourse, records, safeSlug } = await getTodayRecords(req.query.course);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="futes-dts-attendance-${today}${safeSlug}.pdf"`
    );

    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    doc.pipe(res);

    doc.fontSize(16).fillColor('#0f172a').text('FUTES Class Attendance Report', {
      align: 'left',
    });
    doc.moveDown(0.3);
    doc
      .fontSize(10)
      .fillColor('#475569')
      .text(
        `Date: ${today} • ${
          cleanCourse ? `Course: ${cleanCourse}` : 'All Courses'
        } • Total Signed In: ${records.length}`
      );

    doc.moveDown(1);

    if (records.length === 0) {
      doc.fillColor('#0f172a').fontSize(10).text('No attendance records recorded for this selection today.');
    } else {
      const grouped = groupAttendanceByCourse(records);

      grouped.forEach((group, groupIndex) => {
        if (doc.y > doc.page.height - 110) {
          doc.addPage();
        }

        doc
          .fontSize(11.5)
          .fillColor('#146c43')
          .text(`${group.course} (${group.items.length})`);
        doc
          .moveTo(doc.page.margins.left, doc.y + 2)
          .lineTo(doc.page.width - doc.page.margins.right, doc.y + 2)
          .strokeColor('#cbd5e1')
          .lineWidth(0.75)
          .stroke();
        doc.moveDown(0.45);

        group.items.forEach((row, index) => {
          if (doc.y > doc.page.height - 70) {
            doc.addPage();
            doc.fontSize(10).fillColor('#146c43').text(`${group.course} (continued)`);
            doc.moveDown(0.35);
          }

          doc
            .fontSize(9.5)
            .fillColor('#0f172a')
            .text(
              `  ${index + 1}. ${row.reg_no}  |  ${row.full_name}  |  ${row.session_type}  |  ${row.signed_in_time}`
            );
          doc.moveDown(0.28);
        });

        if (groupIndex < grouped.length - 1) {
          doc.moveDown(0.65);
        }
      });
    }

    doc.end();
  } catch (err) {
    console.error('PDF export error:', err);
    if (!res.headersSent) {
      return res.status(500).json({ error: 'Database error while generating PDF.' });
    }
  }
});

async function startServer() {
  await ensureTables();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FUTES DTS Attendance server running on http://localhost:${PORT}`);
    console.log(`Connected to Turso: ${process.env.TURSO_DATABASE_URL}`);
    console.log(`Class PIN protection is ACTIVE (PIN: ${REQUIRED_CLASS_PIN})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
