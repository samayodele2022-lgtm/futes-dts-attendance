const crypto = require('crypto');
const path = require('path');
const express = require('express');
const PDFDocument = require('pdfkit');
const { queryAll, queryOne, runQuery } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const REQUIRED_CLASS_PIN = process.env.CLASS_PIN
  ? String(process.env.CLASS_PIN).trim()
  : crypto.randomInt(1000, 10000).toString();
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const AUTH_COOKIE_NAME = 'futes_lec_auth';

const ALLOWED_SESSIONS = new Set(['Lecture', 'Practical', 'Tutorial']);
const rateBuckets = new Map();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '16kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createRateLimiter(windowMs, maxRequests) {
  return (req, res, next) => {
    const key = `${req.path}:${req.ip || 'unknown'}`;
    const now = Date.now();
    const entry = rateBuckets.get(key);

    if (!entry || now > entry.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (entry.count >= maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
    }

    entry.count += 1;
    return next();
  };
}

function signToken(payloadObj) {
  const data = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

const DEVICE_COOKIE_NAME = 'futes_device';

function getOrCreateDeviceBinding(req, res) {
  const cookies = parseCookies(req);
  const existing = verifyToken(cookies[DEVICE_COOKIE_NAME]);
  if (existing?.did && existing?.didHash) {
    return { deviceId: existing.did, deviceHash: existing.didHash, isNew: false };
  }
  const deviceId = crypto.randomBytes(24).toString('hex');
  const deviceHash = crypto.createHash('sha256').update(deviceId).digest('hex');
  const token = signToken({ did: deviceId, didHash: deviceHash, iat: Date.now() });
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(DEVICE_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: 180 * 24 * 60 * 60 * 1000,
  });
  return { deviceId, deviceHash, isNew: true };
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  return Object.fromEntries(
    header
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const idx = p.indexOf('=');
        return [p.slice(0, idx), decodeURIComponent(p.slice(idx + 1))];
      })
  );
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashPin(pin) {
  return crypto.createHash('sha256').update(String(pin)).digest('hex');
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function recordSecurityFlag({ userId = null, sessionId = null, reason, details = '' }) {
  try {
    await runQuery(
      `INSERT INTO security_flags (user_id, session_id, reason, details, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [userId, sessionId, reason, details, new Date().toISOString()]
    );
  } catch (err) {
    console.error('Security flag insert error:', err);
  }
}

async function getAuthenticatedLecturer(req) {
  const cookies = parseCookies(req);
  const session = verifyToken(cookies[AUTH_COOKIE_NAME]);
  if (!session || !session.userId) return null;
  return queryOne(
    `SELECT id, email, full_name, role, matric_or_staff_id
     FROM users
     WHERE id = ? AND role IN ('lecturer', 'hod', 'admin')`,
    [session.userId]
  );
}

async function requireLecturer(req, res, next) {
  const lecturer = await getAuthenticatedLecturer(req);
  if (!lecturer) {
    return res.status(401).json({ error: 'Lecturer sign-in required.' });
  }
  req.lecturer = lecturer;
  return next();
}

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
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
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
  const cleanCourse = String(courseFilter || '').trim().slice(0, 140);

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
      device_id TEXT,
      lat REAL,
      lng REAL,
      accuracy_m REAL,
      created_at TEXT NOT NULL,
      UNIQUE(reg_no, course, session_type, attendance_date)
    )
  `);

  for (const [col, def] of [
    ['device_id', 'TEXT'],
    ['lat', 'REAL'],
    ['lng', 'REAL'],
    ['accuracy_m', 'REAL'],
  ]) {
    try {
      await runQuery(`ALTER TABLE attendance ADD COLUMN ${col} ${def}`);
    } catch {
      // Column already exists
    }
  }

  await runQuery(`
    CREATE TABLE IF NOT EXISTS student_courses (
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (student_id, course_id)
    )
  `);
}

app.get('/lecturer', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'lecturer.html'));
});

app.post('/api/lecturer/register', createRateLimiter(60 * 1000, 10), async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const fullName = String(req.body?.fullName || '').trim().slice(0, 120);
    const staffId =
      String(req.body?.staffId || '').trim().toUpperCase().slice(0, 40) || `STF-${Date.now()}`;

    if (!email.includes('@') || password.length < 8 || !fullName) {
      return res.status(400).json({ error: 'Full name, valid email, and 8+ char password required.' });
    }

    const existing = await queryOne(
      'SELECT id, email, matric_or_staff_id FROM users WHERE LOWER(email) = ? OR UPPER(matric_or_staff_id) = ?',
      [email, staffId]
    );
    if (existing) {
      return res.status(409).json({ error: 'An account with that email already exists.' });
    }

    const passwordHash = hashPassword(password);
    const created = await runQuery(
      `INSERT INTO users (matric_or_staff_id, email, password_hash, full_name, role)
       VALUES (?, ?, ?, ?, 'lecturer')`,
      [staffId, email, passwordHash, fullName]
    );

    const userId = Number(created.lastInsertRowid);
    const token = signToken({ userId, exp: Date.now() + 12 * 60 * 60 * 1000 });
    res.cookie(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      maxAge: 12 * 60 * 60 * 1000,
    });
    return res.status(201).json({ message: 'Lecturer account created.' });
  } catch (err) {
    console.error('Lecturer register error:', err);
    const code = String(err?.code || err?.cause?.code || '');
    const msg = String(err?.message || err?.cause?.message || '').toLowerCase();
    if (
      code === 'SQLITE_CONSTRAINT' ||
      code === 'SQLITE_CONSTRAINT_UNIQUE' ||
      msg.includes('unique constraint failed') ||
      msg.includes('sqlite_constraint')
    ) {
      return res.status(409).json({ error: 'An account with that email or Staff ID already exists.' });
    }
    return res.status(500).json({ error: 'Database error while creating account.' });
  }
});

app.post('/api/lecturer/login', createRateLimiter(60 * 1000, 15), async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    const user = await queryOne(
      'SELECT id, password_hash, role FROM users WHERE LOWER(email) = ?',
      [email]
    );
    if (
      !user ||
      !['lecturer', 'hod', 'admin'].includes(user.role) ||
      !verifyPassword(password, user.password_hash)
    ) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const token = signToken({ userId: user.id, exp: Date.now() + 12 * 60 * 60 * 1000 });
    res.cookie(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      maxAge: 12 * 60 * 60 * 1000,
    });
    return res.json({ message: 'Signed in.' });
  } catch (err) {
    console.error('Lecturer login error:', err);
    return res.status(500).json({ error: 'Database error while signing in.' });
  }
});

app.post('/api/lecturer/logout', (req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME);
  return res.json({ ok: true });
});

app.get('/api/lecturer/me', async (req, res) => {
  const lecturer = await getAuthenticatedLecturer(req);
  return res.json({ lecturer: lecturer || null });
});

app.post('/api/sessions', requireLecturer, async (req, res) => {
  try {
    const courseId = Number(req.body?.courseId);
    const sessionType = String(req.body?.sessionType || 'Lecture').trim();
    const durationMinutes = Math.min(180, Math.max(5, Number(req.body?.durationMinutes || 15)));
    const radiusM = Math.min(500, Math.max(20, Number(req.body?.radiusM || 80)));
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);

    if (!courseId || !ALLOWED_SESSIONS.has(sessionType)) {
      return res.status(400).json({ error: 'Valid course and session type are required.' });
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'Hall GPS coordinates are required to lock the PIN.' });
    }

    const pin = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + durationMinutes * 60 * 1000).toISOString();

    await runQuery(
      `INSERT INTO sessions (course_id, lecturer_id, session_type, pin, pin_hash, lat, lng, radius_m, is_open, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [courseId, req.lecturer.id, sessionType, pin, hashPin(pin), lat, lng, radiusM, expiresAt]
    );

    return res.status(201).json({ pin, radiusM, durationMinutes, expiresAt });
  } catch (err) {
    console.error('Session create error:', err);
    return res.status(500).json({ error: 'Database error while creating session.' });
  }
});

app.get('/api/sessions', requireLecturer, async (req, res) => {
  const rows = await queryAll(
    `SELECT s.id, s.session_type, s.pin, s.radius_m, s.is_open, s.expires_at, s.ended_at, s.created_at,
            CASE WHEN s.is_open = 1 THEN s.lat ELSE NULL END AS lat,
            CASE WHEN s.is_open = 1 THEN s.lng ELSE NULL END AS lng,
            (c.code || ' - ' || c.title) AS course_label
     FROM sessions s
     LEFT JOIN courses c ON c.id = s.course_id
     WHERE s.lecturer_id = ?
     ORDER BY s.id DESC
     LIMIT 25`,
    [req.lecturer.id]
  );
  return res.json({ sessions: rows });
});

app.post('/api/sessions/:id/close', requireLecturer, async (req, res) => {
  await runQuery(
    'UPDATE sessions SET is_open = 0, lat = NULL, lng = NULL, ended_at = ? WHERE id = ? AND lecturer_id = ?',
    [new Date().toISOString(), Number(req.params.id), req.lecturer.id]
  );
  return res.json({ closed: true });
});

app.get('/api/security-flags', requireLecturer, async (req, res) => {
  const rows = await queryAll(
    `SELECT reason, details, created_at
     FROM security_flags
     ORDER BY id DESC
     LIMIT 50`
  );
  return res.json({ flags: rows });
});
app.post('/api/lecturer/students/:regNo/reset-device', requireLecturer, async (req, res) => {
  try {
    const cleanRegNo = String(req.params.regNo || '').trim().toUpperCase();
    if (!cleanRegNo) {
      return res.status(400).json({ error: 'Registration number is required.' });
    }
    const existing = await queryOne('SELECT reg_no FROM students WHERE UPPER(reg_no) = ?', [cleanRegNo]);
    if (!existing) {
      return res.status(404).json({ error: 'Student not found.' });
    }
    await runQuery(
      'UPDATE students SET device_id_hash = NULL, device_reset_by_lecturer = 1 WHERE UPPER(reg_no) = ?',
      [cleanRegNo]
    );
    return res.json({ ok: true, reg_no: cleanRegNo, message: 'Device binding reset. Student can bind one new phone.' });
  } catch (err) {
    console.error('Device reset error:', err);
    return res.status(500).json({ error: 'Failed to reset device binding.' });
  }
});

app.get('/api/config', (req, res) => {
  res.json({
    pinRequired: Boolean(REQUIRED_CLASS_PIN),
  });
});

app.get('/api/students/:regNo', createRateLimiter(60 * 1000, 40), async (req, res) => {
  try {
    const cleanRegNo = String(req.params.regNo || '').trim().toUpperCase().slice(0, 40);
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

app.post('/api/students', createRateLimiter(60 * 1000, 15), async (req, res) => {
  try {
    const cleanRegNo = String(req.body?.regNo || '').trim().toUpperCase().slice(0, 40);
    const cleanName = String(req.body?.fullName || '').trim().slice(0, 120);
    const cleanDept =
      String(req.body?.department || 'Data Science').trim().slice(0, 100) || 'Data Science';

    if (!cleanRegNo || !cleanName) {
      return res.status(400).json({ error: 'Reg/Matric number and full name are required.' });
    }

    const existing = await queryOne(
      'SELECT reg_no, full_name, department FROM students WHERE UPPER(reg_no) = ?',
      [cleanRegNo]
    );

    if (existing) {      const { deviceHash } = getOrCreateDeviceBinding(req, res);
      const boundRow = await queryOne(
        const { deviceHash } = getOrCreateDeviceBinding(req, res);
        'SELECT device_id_hash, device_reset_by_lecturer FROM students WHERE UPPER(reg_no) = ?',
        [cleanRegNo]
      );
      const isReset = Number(boundRow?.device_reset_by_lecturer) === 1;
      if (boundRow?.device_id_hash && !isReset && boundRow.device_id_hash !== deviceHash) {
        return res.status(409).json({
          code: 'DEVICE_ALREADY_BOUND_OTHER_DEVICE',
          error: 'This registration number is already bound to another device. Please visit your lecturer to reset your device binding.'
        });
      }
      if (!boundRow?.device_id_hash || isReset) {
        await runQuery(
          'UPDATE students SET device_id_hash = ?, device_bound_at = ?, device_reset_by_lecturer = 0 WHERE UPPER(reg_no) = ?',
          [deviceHash, new Date().toISOString(), cleanRegNo]
        );
      }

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
      'INSERT INTO students (reg_no, full_name, department, created_at, device_id_hash, device_bound_at, device_reset_by_lecturer) VALUES (?, ?, ?, ?, ?, ?, 0)',
      [cleanRegNo, cleanName, cleanDept, nowIso, deviceHash, nowIso]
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
    return res.status(500).json({ error: 'Database error while enrolling student.', detail: err?.code || err?.message || String(err) });
  }
});

app.get('/api/faculties', async (req, res) => {
  try {
    const rows = await queryAll('SELECT id, code, name FROM faculties ORDER BY name ASC');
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
      : await queryAll('SELECT id, faculty_id, code, name FROM departments ORDER BY name ASC');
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
    const cleanRegNo = String(req.params.regNo || '').trim().toUpperCase().slice(0, 40);
    const student = await queryOne(
      'SELECT id FROM users WHERE UPPER(matric_or_staff_id) = ?',
      [cleanRegNo]
    );
    if (!student) {
      return res.json({ courseIds: [] });
    }

    const rows = await queryAll('SELECT course_id FROM student_courses WHERE student_id = ?', [
      student.id,
    ]);
    return res.json({ courseIds: rows.map((r) => r.course_id) });
  } catch (err) {
    console.error('Student courses fetch error:', err);
    return res.status(500).json({ error: 'Database error while loading saved courses.' });
  }
});

app.put('/api/students/:regNo/courses', createRateLimiter(60 * 1000, 20), async (req, res) => {
  try {
    const cleanRegNo = String(req.params.regNo || '').trim().toUpperCase().slice(0, 40);
    const fullName = String(req.body?.fullName || '').trim().slice(0, 120) || cleanRegNo;
    const facultyId = req.body?.facultyId ? Number(req.body.facultyId) : null;
    const departmentId = req.body?.departmentId ? Number(req.body.departmentId) : null;
    const level = req.body?.level ? Number(req.body.level) : null;
    const courseIds = Array.isArray(req.body?.courseIds)
      ? [
          ...new Set(
            req.body.courseIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
          ),
        ].slice(0, 50)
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

app.post('/api/attendance', createRateLimiter(60 * 1000, 20), async (req, res) => {
  const providedPin = String(req.body?.classPin || '').trim();
  const cleanRegNo = String(req.body?.regNo || '').trim().toUpperCase().slice(0, 40);
  const cleanName = String(req.body?.fullName || '').trim().slice(0, 120);
  const cleanCourse = String(req.body?.course || '').trim().slice(0, 140);
  const cleanSession = String(req.body?.sessionType || '').trim();
  const confirmed = Boolean(req.body?.confirmed);
  const deviceId = req.body?.deviceId ? String(req.body.deviceId).trim().slice(0, 100) : null;
  const studentLat = req.body?.lat != null ? Number(req.body.lat) : null;
  const studentLng = req.body?.lng != null ? Number(req.body.lng) : null;
  const accuracyM = req.body?.accuracy != null ? Number(req.body.accuracy) : null;

  if (!cleanRegNo || !cleanName || !cleanCourse || !cleanSession) {
    return res.status(400).json({
      error: 'Please complete Reg/Matric number, Full Name, Course, and Session Type.',
    });
  }

  if (!ALLOWED_SESSIONS.has(cleanSession)) {
    return res.status(400).json({ error: 'Invalid session type.' });
  }

  if (!confirmed) {
    return res.status(400).json({
      error: 'Please confirm that you are physically present in class.',
    });
  }

  try {
    const courseCode = cleanCourse.split(' - ')[0].trim().toUpperCase();
    const activeSessions = await queryAll(
      `SELECT s.id, s.pin, s.pin_hash, s.lat, s.lng, s.radius_m, s.expires_at, c.code
       FROM sessions s
       LEFT JOIN courses c ON c.id = s.course_id
       WHERE s.is_open = 1 AND s.session_type = ?
       ORDER BY s.id DESC`,
      [cleanSession]
    );

    const matchedSession = activeSessions.find((s) => {
      if (courseCode && s.code && String(s.code).toUpperCase() !== courseCode) return false;
      if (s.pin_hash) return timingSafeEqualStr(hashPin(providedPin), s.pin_hash);
      return timingSafeEqualStr(providedPin, s.pin);
    });

    if (activeSessions.length > 0) {
      if (!matchedSession) {
        await recordSecurityFlag({
          reason: 'INVALID_SESSION_PIN',
          details: `${cleanRegNo} attempted ${cleanCourse} (${cleanSession}) with invalid/expired PIN`,
        });
        return res.status(401).json({ error: 'Invalid, expired, or closed class PIN for this session.' });
      }

      if (matchedSession.expires_at && new Date(matchedSession.expires_at) < new Date()) {
        await recordSecurityFlag({
          sessionId: matchedSession.id,
          reason: 'EXPIRED_SESSION_PIN',
          details: `${cleanRegNo} tried to use expired PIN on session ${matchedSession.id}`,
        });
        return res.status(401).json({ error: 'This class PIN has expired.' });
      }

      if (Number.isFinite(matchedSession.lat) && Number.isFinite(matchedSession.lng)) {
        if (!Number.isFinite(studentLat) || !Number.isFinite(studentLng)) {
          await recordSecurityFlag({
            sessionId: matchedSession.id,
            reason: 'MISSING_GPS',
            details: `${cleanRegNo} checked in without GPS coordinates`,
          });
          return res.status(403).json({
            error: 'Location access is required to verify you are inside the lecture hall.',
          });
        }

        const distanceM = Math.round(
          haversineMeters(studentLat, studentLng, matchedSession.lat, matchedSession.lng)
        );
        const allowedRadius = Number(matchedSession.radius_m || 80);

        if (distanceM > allowedRadius) {
          await recordSecurityFlag({
            sessionId: matchedSession.id,
            reason: 'OUT_OF_GEOFENCE',
            details: `${cleanRegNo} was ${distanceM}m away (limit ${allowedRadius}m)`,
          });
          return res.status(403).json({
            error: `You appear to be ${distanceM}m from the lecture hall (max ${allowedRadius}m allowed).`,
          });
        }

        if (Number.isFinite(accuracyM) && accuracyM > 120) {
          await recordSecurityFlag({
            sessionId: matchedSession.id,
            reason: 'LOW_GPS_ACCURACY',
            details: `${cleanRegNo} GPS accuracy was ${accuracyM}m`,
          });
        }
      }
    } else if (REQUIRED_CLASS_PIN) {
      if (!providedPin || !timingSafeEqualStr(providedPin, REQUIRED_CLASS_PIN)) {
        return res.status(401).json({
          error: 'Invalid or missing class PIN for this session.',
        });
      }
    }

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

    if (deviceId) {
      const otherDeviceUser = await queryOne(
        `SELECT reg_no FROM attendance
         WHERE attendance_date = ? AND device_id = ? AND UPPER(reg_no) != ?
         LIMIT 1`,
        [attendanceDate, deviceId, cleanRegNo]
      );
      if (otherDeviceUser) {
        await recordSecurityFlag({
          sessionId: matchedSession?.id || null,
          reason: 'SHARED_DEVICE',
          details: `Device ${deviceId.slice(0, 12)} used for both ${otherDeviceUser.reg_no} and ${cleanRegNo}`,
        });
      }
    }

    const { deviceHash } = getOrCreateDeviceBinding(req, res);
    let flagged = 0;
    let flagReason = null;
    try {
      const existingStudent = await queryOne('SELECT reg_no, device_id_hash, device_reset_by_lecturer FROM students WHERE UPPER(reg_no) = ?', [cleanRegNo]);
      if (existingStudent) {
        if (!existingStudent.device_id_hash || Number(existingStudent.device_reset_by_lecturer) === 1) {
          await runQuery('UPDATE students SET device_id_hash = ?, device_bound_at = ?, device_reset_by_lecturer = 0 WHERE UPPER(reg_no) = ?', [deviceHash, new Date().toISOString(), cleanRegNo]);
        } else if (existingStudent.device_id_hash !== deviceHash) {
          return res.status(403).json({
            code: 'DEVICE_MISMATCH_CHECKIN',
            error: 'This registration number is bound to another device. Please ask your lecturer to reset your device binding.'
          });
        }
      }
    } catch (bindErr) {
      console.warn('Device binding check skipped:', bindErr?.message || bindErr);
    }
    await runQuery(
      `INSERT INTO attendance (
        reg_no, full_name, course, session_type, attendance_date, signed_in_time,
        device_id, lat, lng, accuracy_m, created_at, device_id_hash, flag_reason, flagged
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cleanRegNo,
        cleanName,
        cleanCourse,
        cleanSession,
        attendanceDate,
        signedInTime,
        deviceId,
        studentLat,
        studentLng,
        accuracyM,
        nowIso,
        deviceHash,
        flagReason,
        flagged
      ]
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
    const cleanCourse = String(req.query.course || '').trim().slice(0, 140);
    const cleanSession = String(req.query.session || '').trim();
    const params = [today];
    let filterClause = '';

    if (cleanCourse) {
      filterClause += ' AND course = ?';
      params.push(cleanCourse);
    }

    if (cleanSession && ALLOWED_SESSIONS.has(cleanSession)) {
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
      const sharePct = totalCheckins > 0 ? Math.round((checkins / totalCheckins) * 100) : 0;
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
      session: cleanSession && ALLOWED_SESSIONS.has(cleanSession) ? cleanSession : null,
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

app.post('/api/students/:regNo/reset-device', async (req, res) => {
  try {
    const lecturer = await getAuthenticatedLecturer(req);
    if (!lecturer) return res.status(401).json({ error: 'Unauthorized.' });
    const regNo = String(req.params.regNo || '').trim().toUpperCase();
    if (!regNo) return res.status(400).json({ error: 'Registration number is required.' });
    await runQuery(
      'UPDATE students SET device_id_hash = NULL, device_bound_at = NULL, device_reset_by_lecturer = 1 WHERE UPPER(reg_no) = ?',
      [regNo]
    );
    return res.json({ ok: true, reg_no: regNo, message: 'Device binding reset. Next check-in will bind the new device.' });
  } catch (err) {
    console.error('Reset device error:', err);
    return res.status(500).json({ error: 'Database error while resetting device.' });
  }
});

async function startServer() {
  await ensureTables();
  try {
    await runQuery('ALTER TABLE sessions ADD COLUMN ended_at TEXT');
  } catch (e) {
    if (!String(e?.message || '').toLowerCase().includes('duplicate column')) {
      console.warn('ended_at migration:', e?.message || e);
    }
  }
  const deviceMigrations = [
    'ALTER TABLE students ADD COLUMN device_id_hash TEXT',
    'ALTER TABLE students ADD COLUMN device_bound_at TEXT',
    'ALTER TABLE students ADD COLUMN device_reset_by_lecturer INTEGER DEFAULT 0',
    'ALTER TABLE attendance ADD COLUMN device_id_hash TEXT',
    'ALTER TABLE attendance ADD COLUMN flag_reason TEXT',
    'ALTER TABLE attendance ADD COLUMN flagged INTEGER DEFAULT 0'
  ];
  for (const sql of deviceMigrations) {
    try {
      await runQuery(sql);
    } catch (e) {
      if (!String(e?.message || '').toLowerCase().includes('duplicate column')) {
        console.warn('device migration:', e?.message || e);
      }
    }
  }
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FUTES DTS Attendance server running on http://localhost:${PORT}`);
    console.log('Connected to Turso database.');
    console.log(`Class PIN protection is ${REQUIRED_CLASS_PIN ? 'ACTIVE' : 'OFF'}.`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
