const { createClient } = require('@libsql/client');

const CATALOG = [
  {
    code: 'FCIT',
    name: 'Faculty of Computing and Information Technology',
    departments: [
      { code: 'CSC', name: 'Computer Science' },
      { code: 'CYS', name: 'Cyber Security' },
      { code: 'DTS', name: 'Data Science' },
      { code: 'ICT', name: 'Information and Communications Technology' },
      { code: 'SEN', name: 'Software Engineering' },
    ],
  },
  {
    code: 'FET',
    name: 'Faculty of Engineering and Technology',
    departments: [
      { code: 'ABE', name: 'Agricultural and Biosystems Engineering' },
      { code: 'BME', name: 'Biomedical Engineering' },
      { code: 'CEE', name: 'Civil and Environmental Engineering' },
      { code: 'CPE', name: 'Computer Engineering' },
      { code: 'EEE', name: 'Electrical and Electronics Engineering' },
      { code: 'MEE', name: 'Mechanical Engineering' },
      { code: 'MNE', name: 'Mining Engineering' },
      { code: 'RME', name: 'Robotics and Mechatronics Engineering' },
    ],
  },
  {
    code: 'FES',
    name: 'Faculty of Environmental Sciences',
    departments: [
      { code: 'ARC', name: 'Architecture' },
      { code: 'BLD', name: 'Building Technology' },
      { code: 'ESM', name: 'Environmental Science and Management' },
      { code: 'EST', name: 'Estate Management and Valuation' },
      { code: 'FRM', name: 'Forestry and Environmental Management' },
      { code: 'GIS', name: 'Geographic Information System and Remote Sensing' },
      { code: 'IND', name: 'Industrial Design' },
      { code: 'QSV', name: 'Quantity Surveying' },
      { code: 'SVG', name: 'Surveying and Geoinformatics' },
      { code: 'URP', name: 'Urban and Regional Planning' },
    ],
  },
  {
    code: 'FSC',
    name: 'Faculty of Science',
    departments: [
      { code: 'AEB', name: 'Animal and Environmental Biology' },
      { code: 'BCH', name: 'Biochemistry' },
      { code: 'BIO', name: 'Biology' },
      { code: 'BTC', name: 'Biotechnology' },
      { code: 'CHM', name: 'Chemistry' },
      { code: 'ECT', name: 'Environmental Chemistry and Toxicology' },
      { code: 'FRS', name: 'Forensic Science' },
      { code: 'GLY', name: 'Geology' },
      { code: 'MTH', name: 'Mathematics' },
      { code: 'MCB', name: 'Microbiology' },
      { code: 'PHY', name: 'Physics' },
      { code: 'SLT', name: 'Science Laboratory Technology' },
      { code: 'STA', name: 'Statistics' },
    ],
  },
  {
    code: 'GST',
    name: 'General Studies Unit',
    departments: [
      { code: 'GSU', name: 'General Studies' },
    ],
  },
];

const STARTER_COURSES = [
  { deptCode: 'GSU', code: 'GST 111', title: 'Communication in English', level: 100, isShared: 1 },
  { deptCode: 'DTS', code: 'DTS 101', title: 'Introduction to Data Science', level: 100, isShared: 0 },
  { deptCode: 'SEN', code: 'SEN 101', title: 'Introduction to Software Engineering', level: 100, isShared: 0 },
  { deptCode: 'CSC', code: 'CSC 101', title: 'Introduction to Computer Science', level: 100, isShared: 0 },
];

async function main() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url || !authToken) {
    throw new Error('Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN');
  }

  const db = createClient({ url, authToken });
  await db.execute('PRAGMA foreign_keys = ON');

  const deptIdByCode = new Map();

  for (const faculty of CATALOG) {
    await db.execute({
      sql: `INSERT INTO faculties (code, name) VALUES (?, ?)
            ON CONFLICT(name) DO UPDATE SET code = COALESCE(faculties.code, excluded.code)`,
      args: [faculty.code, faculty.name],
    });

    const facRow = await db.execute({
      sql: 'SELECT id FROM faculties WHERE name = ? OR code = ? LIMIT 1',
      args: [faculty.name, faculty.code],
    });
    const facultyId = facRow.rows[0].id;

    for (const dept of faculty.departments) {
      await db.execute({
        sql: `INSERT INTO departments (faculty_id, code, name) VALUES (?, ?, ?)
              ON CONFLICT(faculty_id, name) DO UPDATE SET code = COALESCE(departments.code, excluded.code)`,
        args: [facultyId, dept.code, dept.name],
      });

      const deptRow = await db.execute({
        sql: 'SELECT id FROM departments WHERE faculty_id = ? AND name = ? LIMIT 1',
        args: [facultyId, dept.name],
      });
      deptIdByCode.set(dept.code, deptRow.rows[0].id);
    }
  }

  for (const course of STARTER_COURSES) {
    const departmentId = deptIdByCode.get(course.deptCode);
    if (!departmentId) continue;

    await db.execute({
      sql: `INSERT OR IGNORE INTO courses (code, title, department_id, level, is_shared)
            VALUES (?, ?, ?, ?, ?)`,
      args: [course.code, course.title, departmentId, course.level, course.isShared],
    });
  }

  const counts = await db.execute(`
    SELECT
      (SELECT COUNT(*) FROM faculties) AS faculties,
      (SELECT COUNT(*) FROM departments) AS departments,
      (SELECT COUNT(*) FROM courses) AS courses
  `);
  console.log('Seed summary:', counts.rows[0]);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
