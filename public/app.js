const ENROLLED_STORAGE_KEY = 'futes_dts_enrolled_student';
const DEVICE_ID_STORAGE_KEY = 'futes_device_id';
const ROLE_STORAGE_KEY = 'futes_selected_role';

const attendanceForm = document.getElementById('attendance-form');
const matricInput = document.getElementById('matric-no');
const sessionTypeSelect = document.getElementById('session-type');
const fullNameInput = document.getElementById('full-name');
const courseSelect = document.getElementById('course');
const courseSourceHint = document.getElementById('course-source-hint');
const classPinInput = document.getElementById('class-pin');
const pinFieldWrapper = document.getElementById('pin-field-wrapper');
const confirmCheck = document.getElementById('confirm-check');
const submitBtn = document.getElementById('submit-btn');
const lookupHint = document.getElementById('lookup-hint');
const feedbackBanner = document.getElementById('feedback-banner');

const attendanceTbody = document.getElementById('attendance-tbody');
const logSubtitle = document.getElementById('log-subtitle');
const courseFilterSelect = document.getElementById('course-filter');
const exportCsvBtn = document.getElementById('export-csv-btn');
const exportPdfBtn = document.getElementById('export-pdf-btn');

const sessionFilterSelect = document.getElementById('session-filter');
const statsSubtitle = document.getElementById('stats-subtitle');
const statUniqueStudents = document.getElementById('stat-unique-students');
const statTotalCheckins = document.getElementById('stat-total-checkins');
const statCoursesActive = document.getElementById('stat-courses-active');
const statAttendanceRate = document.getElementById('stat-attendance-rate');
const statsChartWrap = document.getElementById('stats-chart-wrap');
const statsByCourseList = document.getElementById('stats-by-course');
const statsTopStudentsList = document.getElementById('stats-top-students');

const enrollSection = document.getElementById('enroll-section');
const enrollForm = document.getElementById('enroll-form');
const enrollRegNoInput = document.getElementById('enroll-reg-no');
const enrollFullNameInput = document.getElementById('enroll-full-name');
const enrollFacultySelect = document.getElementById('enroll-faculty');
const enrollDepartmentSelect = document.getElementById('enroll-department');
const enrollLevelSelect = document.getElementById('enroll-level');
const coursePickerList = document.getElementById('course-picker-list');
const enrollStatus = document.getElementById('enroll-status');

const enrolledBanner = document.getElementById('enrolled-banner');
const enrolledSummary = document.getElementById('enrolled-summary');
const editCoursesBtn = document.getElementById('edit-courses-btn');
const changeStudentBtn = document.getElementById('change-student-btn');

const roleGateSection = document.getElementById('role-gate');
const studentPortalContainer = document.getElementById('student-portal');
const chooseStudentBtn = document.getElementById('choose-student-btn');
const chooseLecturerBtn = document.getElementById('choose-lecturer-btn');
const switchRoleBtn = document.getElementById('switch-role-btn');

const defaultCourseOptions = courseSelect
  ? Array.from(courseSelect.options)
      .filter((opt) => opt.value)
      .map((opt) => ({ value: opt.value, label: opt.textContent }))
  : [];

let lookupTimer = null;
let loadedCatalogCourses = [];

function showRoleGate() {
  try {
    sessionStorage.removeItem(ROLE_STORAGE_KEY);
  } catch {}
  studentPortalContainer?.classList.add('hidden');
  roleGateSection?.classList.remove('hidden');
}

function openStudentPortal() {
  try {
    sessionStorage.setItem(ROLE_STORAGE_KEY, 'student');
  } catch {}
  roleGateSection?.classList.add('hidden');
  studentPortalContainer?.classList.remove('hidden');
}

function initRoleGate() {
  chooseStudentBtn?.addEventListener('click', openStudentPortal);
  chooseLecturerBtn?.addEventListener('click', () => {
    window.location.href = '/lecturer.html';
  });
  switchRoleBtn?.addEventListener('click', showRoleGate);

  const params = new URLSearchParams(window.location.search);
  let savedRole = null;
  try {
    savedRole = sessionStorage.getItem(ROLE_STORAGE_KEY);
  } catch {}

  if (params.get('role') === 'student' || savedRole === 'student') {
    openStudentPortal();
  } else {
    showRoleGate();
  }
}

function getOrCreateDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

function getCurrentLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });
}

function showFeedback(message, type = 'success') {
  if (!feedbackBanner) return;
  feedbackBanner.textContent = message;
  feedbackBanner.className = `feedback-banner ${type}`;
  feedbackBanner.classList.remove('hidden');
}

function clearFeedback() {
  if (!feedbackBanner) return;
  feedbackBanner.textContent = '';
  feedbackBanner.className = 'feedback-banner hidden';
}

function getSavedStudent() {
  try {
    const raw = localStorage.getItem(ENROLLED_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveStudentLocally(student) {
  try {
    localStorage.setItem(ENROLLED_STORAGE_KEY, JSON.stringify(student));
  } catch (err) {
    console.error('Could not save student profile locally:', err);
  }
}

function clearSavedStudent() {
  try {
    localStorage.removeItem(ENROLLED_STORAGE_KEY);
  } catch (err) {
    console.error('Could not clear saved student profile:', err);
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDisplayName(value) {
  return String(value ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function formatCourseOptionLabel(course) {
  return `${course.code} - ${course.title}`;
}

function populateAttendanceCourses(courses, fromSavedSelection = false) {
  if (!courseSelect) return;
  const previousValue = courseSelect.value;

  courseSelect.innerHTML = '<option value="" disabled selected>Select course</option>';

  const items =
    courses && courses.length > 0
      ? courses.map((c) => ({
          value: typeof c === 'string' ? c : formatCourseOptionLabel(c),
          label: typeof c === 'string' ? c : formatCourseOptionLabel(c),
        }))
      : defaultCourseOptions;

  for (const item of items) {
    const opt = document.createElement('option');
    opt.value = item.value;
    opt.textContent = item.label;
    courseSelect.appendChild(opt);
  }

  if (previousValue && items.some((i) => i.value === previousValue)) {
    courseSelect.value = previousValue;
  }

  if (courseSourceHint) {
    courseSourceHint.textContent = fromSavedSelection
      ? 'Showing your saved courses (click "My Courses" to edit)'
      : 'Showing default courses (save My Courses below to filter)';
  }
}

async function syncStudentCoursesIntoDropdown(regNo) {
  const cleanRegNo = String(regNo || '').trim().toUpperCase();
  if (!cleanRegNo) {
    populateAttendanceCourses(defaultCourseOptions, false);
    return;
  }

  try {
    const [savedRes, allCoursesRes] = await Promise.all([
      fetch(`/api/students/${encodeURIComponent(cleanRegNo)}/courses`),
      fetch('/api/courses'),
    ]);

    if (!savedRes.ok || !allCoursesRes.ok) {
      populateAttendanceCourses(defaultCourseOptions, false);
      return;
    }

    const savedData = await savedRes.json();
    const allData = await allCoursesRes.json();
    const savedIds = new Set((savedData.courseIds || []).map(Number));

    if (savedIds.size === 0) {
      populateAttendanceCourses(defaultCourseOptions, false);
      return;
    }

    const picked = (allData.courses || []).filter((c) => savedIds.has(Number(c.id)));
    populateAttendanceCourses(picked, true);
  } catch (err) {
    console.error('Failed to sync saved student courses:', err);
    populateAttendanceCourses(defaultCourseOptions, false);
  }
}

function applyEnrolledState(student) {
  if (student && student.reg_no && student.full_name) {
    if (enrollSection) enrollSection.classList.add('hidden');
    if (enrolledBanner && enrolledSummary) {
      const deptLabel = student.department_name || student.department || 'Student';
      const levelLabel = student.level ? ` • ${student.level}L` : '';
      enrolledSummary.textContent = `Enrolled as ${student.full_name} (${student.reg_no}) • ${deptLabel}${levelLabel}`;
      enrolledBanner.classList.remove('hidden');
    }
    if (matricInput) {
      matricInput.value = student.reg_no;
      matricInput.readOnly = true;
    }
    if (fullNameInput) {
      fullNameInput.value = student.full_name;
      fullNameInput.readOnly = true;
    }
    if (lookupHint) {
      lookupHint.textContent = 'Locked to your saved enrollment (click "Change / Re-enroll" to switch)';
    }
    syncStudentCoursesIntoDropdown(student.reg_no);
  } else {
    if (enrollSection) enrollSection.classList.remove('hidden');
    if (enrolledBanner) enrolledBanner.classList.add('hidden');
    if (matricInput) matricInput.readOnly = false;
    if (fullNameInput) fullNameInput.readOnly = false;
    if (lookupHint) {
      lookupHint.textContent = 'Type your Reg/Matric No. to auto-fill name';
    }
    populateAttendanceCourses(defaultCourseOptions, false);
  }
}

async function loadFaculties(selectedFacultyId = '') {
  if (!enrollFacultySelect) return;
  try {
    const res = await fetch('/api/faculties');
    const data = await res.json();
    const faculties = data.faculties || [];

    enrollFacultySelect.innerHTML = '<option value="" disabled selected>Select faculty</option>';
    for (const fac of faculties) {
      const opt = document.createElement('option');
      opt.value = fac.id;
      opt.textContent = fac.code ? `${fac.name} (${fac.code})` : fac.name;
      enrollFacultySelect.appendChild(opt);
    }

    if (selectedFacultyId) {
      enrollFacultySelect.value = String(selectedFacultyId);
      await loadDepartments(selectedFacultyId);
    }
  } catch (err) {
    console.error('Failed to load faculties:', err);
    enrollFacultySelect.innerHTML = '<option value="" disabled selected>Unable to load faculties</option>';
  }
}

async function loadDepartments(facultyId, selectedDeptId = '') {
  if (!enrollDepartmentSelect) return;
  if (!facultyId) {
    enrollDepartmentSelect.disabled = true;
    enrollDepartmentSelect.innerHTML = '<option value="" disabled selected>Select faculty first</option>';
    return;
  }

  try {
    const res = await fetch(`/api/departments?faculty_id=${encodeURIComponent(facultyId)}`);
    const data = await res.json();
    const departments = data.departments || [];

    enrollDepartmentSelect.disabled = false;
    enrollDepartmentSelect.innerHTML = '<option value="" disabled selected>Select department</option>';
    for (const dept of departments) {
      const opt = document.createElement('option');
      opt.value = dept.id;
      opt.textContent = dept.name;
      enrollDepartmentSelect.appendChild(opt);
    }

    if (selectedDeptId) {
      enrollDepartmentSelect.value = String(selectedDeptId);
      await loadCoursesForPicker();
    }
  } catch (err) {
    console.error('Failed to load departments:', err);
    enrollDepartmentSelect.innerHTML = '<option value="" disabled selected>Unable to load departments</option>';
  }
}

async function loadCoursesForPicker(preselectedIds = []) {
  if (!coursePickerList) return;
  const deptId = enrollDepartmentSelect?.value || '';
  const level = enrollLevelSelect?.value || '100';

  if (!deptId) {
    coursePickerList.innerHTML = '<p class="hint">Choose your faculty, department, and level to load courses.</p>';
    return;
  }

  coursePickerList.innerHTML = '<p class="hint">Loading courses...</p>';

  try {
    const params = new URLSearchParams({ department_id: deptId, level });
    const res = await fetch(`/api/courses?${params.toString()}`);
    const data = await res.json();
    loadedCatalogCourses = data.courses || [];

    if (loadedCatalogCourses.length === 0) {
      coursePickerList.innerHTML =
        '<p class="hint">No courses seeded for this department/level yet. You can still save your profile.</p>';
      return;
    }

    const preselectedSet = new Set(preselectedIds.map(Number));
    coursePickerList.innerHTML = loadedCatalogCourses
      .map((course) => {
        const checked = preselectedSet.has(Number(course.id)) ? 'checked' : '';
        const sharedTag = course.is_shared ? ' (Shared GST/Core)' : '';
        return `
          <label class="course-checkbox-item">
            <input type="checkbox" name="studentCourse" value="${course.id}" ${checked} />
            <span><strong>${escapeHtml(course.code)}</strong> - ${escapeHtml(course.title)}${escapeHtml(sharedTag)}</span>
          </label>
        `;
      })
      .join('');
  } catch (err) {
    console.error('Failed to load course picker:', err);
    coursePickerList.innerHTML = '<p class="hint">Error loading courses.</p>';
  }
}

async function loadAppConfig() {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) return;
    const data = await res.json();
    if (pinFieldWrapper && classPinInput) {
      if (data.pinRequired) {
        pinFieldWrapper.classList.remove('hidden');
        classPinInput.required = true;
      } else {
        pinFieldWrapper.classList.add('hidden');
        classPinInput.required = false;
      }
    }
  } catch (err) {
    console.error('Config load error:', err);
  }
}

async function lookupStudent(regNo) {
  const cleaned = regNo.trim().toUpperCase();
  if (!cleaned) {
    if (lookupHint) lookupHint.textContent = 'Type your Reg/Matric No. to auto-fill name';
    return;
  }

  try {
    const res = await fetch(`/api/students/${encodeURIComponent(cleaned)}`);
    if (!res.ok) {
      if (lookupHint) lookupHint.textContent = 'Not on roster yet — enter full name or enroll below';
      return;
    }
    const data = await res.json();
    if (data.found && data.student) {
      if (fullNameInput && !fullNameInput.readOnly) {
        fullNameInput.value = data.student.full_name;
      }
      if (lookupHint && !matricInput?.readOnly) {
        lookupHint.textContent = `Verified: ${data.student.department || 'Student'}`;
      }
      await syncStudentCoursesIntoDropdown(cleaned);
    }
  } catch (err) {
    console.error('Roster lookup error:', err);
  }
}

function renderAttendanceRows(records) {
  if (!attendanceTbody) return;

  if (!Array.isArray(records) || records.length === 0) {
    attendanceTbody.innerHTML =
      '<tr><td colspan="5" class="empty-cell">No students signed in for this view today.</td></tr>';
    return;
  }

  attendanceTbody.innerHTML = records
    .map(
      (row) => `
      <tr>
        <td>${escapeHtml(row.reg_no)}</td>
        <td>${escapeHtml(row.full_name)}</td>
        <td>${escapeHtml(row.course)}</td>
        <td>${escapeHtml(row.session_type)}</td>
        <td>${escapeHtml(row.signed_in_time)}</td>
      </tr>
    `
    )
    .join('');
}

function renderStatsChart(byCourse = []) {
  if (!statsChartWrap) return;

  if (!Array.isArray(byCourse) || byCourse.length === 0) {
    statsChartWrap.innerHTML = '<p class="hint">No attendance chart data yet.</p>';
    return;
  }

  const maxPct = Math.max(
    1,
    ...byCourse.map((item) => Number(item.share_pct ?? 0))
  );
  const rowHeight = 38;
  const chartHeight = byCourse.length * rowHeight + 12;

  const svgRows = byCourse
    .map((item, idx) => {
      const sharePct = Number(item.share_pct ?? 0);
      const uniqueStudents = Number(item.unique_students || 0);
      const y = idx * rowHeight + 8;
      const barWidth = Math.max(6, Math.round((sharePct / maxPct) * 320));
      const label = String(item.course || 'Course').split(' - ')[0];

      return `
        <g transform="translate(0, ${y})">
          <text x="0" y="16" class="svg-course-label">${escapeHtml(label)}</text>
          <rect x="115" y="4" width="320" height="18" rx="4" class="svg-bar-track"></rect>
          <rect x="115" y="4" width="${barWidth}" height="18" rx="4" class="svg-bar-fill"></rect>
          <text x="444" y="17" class="svg-count-label">${sharePct}% (${uniqueStudents} stu)</text>
        </g>
      `;
    })
    .join('');

  statsChartWrap.innerHTML = `
    <svg viewBox="0 0 540 ${chartHeight}" class="stats-svg-chart" role="img" aria-label="Course attendance percentage bar chart">
      ${svgRows}
    </svg>
  `;
}

async function loadAttendanceStats() {
  const selectedCourse = (courseFilterSelect?.value || '').trim();
  const selectedSession = (sessionFilterSelect?.value || '').trim();
  const params = new URLSearchParams();
  if (selectedCourse) params.set('course', selectedCourse);
  if (selectedSession) params.set('session', selectedSession);
  const query = params.toString() ? `?${params.toString()}` : '';

  try {
    const res = await fetch(`/api/attendance/stats${query}`);
    const data = await res.json();
    if (!res.ok) return;

    if (statsSubtitle) {
      const scope = selectedCourse ? selectedCourse.split(' - ')[0] : 'All Courses';
      const sessionLabel = selectedSession || 'All Sessions';
      statsSubtitle.textContent = `${data.date} • ${scope} • ${sessionLabel}`;
    }

    if (statUniqueStudents) statUniqueStudents.textContent = String(data.totals?.uniqueStudents ?? 0);
    if (statTotalCheckins) statTotalCheckins.textContent = String(data.totals?.totalCheckins ?? 0);
    if (statCoursesActive) statCoursesActive.textContent = String(data.totals?.coursesActive ?? 0);
    if (statAttendanceRate) {
      const rate = data.totals?.overallRatePct ?? 0;
      const rosterTotal = data.totals?.rosterTotal ?? 0;
      statAttendanceRate.textContent = rosterTotal > 0 ? `${rate}%` : `${rate}% (check-ins)`;
    }

    const byCourse = data.byCourse || [];
    renderStatsChart(byCourse);

    if (statsByCourseList) {
      statsByCourseList.innerHTML = byCourse.length
        ? byCourse
            .map(
              (item) =>
                `<li><span>${escapeHtml(item.course)}</span><strong>${item.share_pct ?? 0}% (${item.unique_students} stu)</strong></li>`
            )
            .join('')
        : '<li class="hint">No course stats yet.</li>';
    }

    if (statsTopStudentsList) {
      const topStudents = data.topStudents || [];
      statsTopStudentsList.innerHTML = topStudents.length
        ? topStudents
            .map(
              (item) =>
                `<li><span>${escapeHtml(formatDisplayName(item.full_name))} (${escapeHtml(item.reg_no)})</span><strong>${item.rate_pct ?? 0}% (${item.sessions_attended})</strong></li>`
            )
            .join('')
        : '<li class="hint">No student stats yet.</li>';
    }
  } catch (err) {
    console.error('Failed to load attendance stats:', err);
  }
}

async function loadTodayAttendance() {
  const selectedCourse = (courseFilterSelect?.value || '').trim();
  const query = selectedCourse ? `?course=${encodeURIComponent(selectedCourse)}` : '';

  if (exportCsvBtn) {
    exportCsvBtn.href = `/api/attendance/export${query}`;
  }
  if (exportPdfBtn) {
    exportPdfBtn.href = `/api/attendance/pdf${query}`;
  }

  try {
    const res = await fetch(`/api/attendance/today${query}`);
    const data = await res.json();
    if (!res.ok) {
      if (logSubtitle) logSubtitle.textContent = 'Unable to load records';
      return;
    }
    if (logSubtitle) {
      const courseLabel = selectedCourse ? ` • ${selectedCourse.split(' - ')[0]}` : '';
      logSubtitle.textContent = `${data.date}${courseLabel} • ${data.count} signed in`;
    }
    renderAttendanceRows(data.records);
  } catch (err) {
    console.error('Failed to load today attendance:', err);
    if (logSubtitle) logSubtitle.textContent = 'Connection error loading records';
  }
}

if (courseFilterSelect) {
  courseFilterSelect.addEventListener('change', () => {
    loadTodayAttendance();
    loadAttendanceStats();
  });
}

if (sessionFilterSelect) {
  sessionFilterSelect.addEventListener('change', () => {
    loadAttendanceStats();
  });
}

if (matricInput) {
  matricInput.addEventListener('input', () => {
    if (matricInput.readOnly) return;
    clearTimeout(lookupTimer);
    lookupTimer = setTimeout(() => {
      lookupStudent(matricInput.value);
    }, 250);
  });
}

if (enrollFacultySelect) {
  enrollFacultySelect.addEventListener('change', () => {
    loadDepartments(enrollFacultySelect.value);
    if (coursePickerList) {
      coursePickerList.innerHTML = '<p class="hint">Now choose your department.</p>';
    }
  });
}

if (enrollDepartmentSelect) {
  enrollDepartmentSelect.addEventListener('change', () => {
    loadCoursesForPicker();
  });
}

if (enrollLevelSelect) {
  enrollLevelSelect.addEventListener('change', () => {
    loadCoursesForPicker();
  });
}

if (editCoursesBtn) {
  editCoursesBtn.addEventListener('click', async () => {
    const saved = getSavedStudent();
    if (!saved) return;

    if (enrollSection) enrollSection.classList.remove('hidden');
    if (enrollRegNoInput) enrollRegNoInput.value = saved.reg_no || '';
    if (enrollFullNameInput) enrollFullNameInput.value = saved.full_name || '';
    if (enrollLevelSelect && saved.level) enrollLevelSelect.value = String(saved.level);

    await loadFaculties(saved.faculty_id || '');
    if (saved.faculty_id && saved.department_id) {
      await loadDepartments(saved.faculty_id, saved.department_id);
      const savedRes = await fetch(`/api/students/${encodeURIComponent(saved.reg_no)}/courses`);
      const savedData = savedRes.ok ? await savedRes.json() : { courseIds: [] };
      await loadCoursesForPicker(savedData.courseIds || []);
    }
    enrollSection?.scrollIntoView({ behavior: 'smooth' });
  });
}

if (changeStudentBtn) {
  changeStudentBtn.addEventListener('click', () => {
    clearSavedStudent();
    if (matricInput) matricInput.value = '';
    if (fullNameInput) fullNameInput.value = '';
    applyEnrolledState(null);
    if (enrollRegNoInput) enrollRegNoInput.focus();
  });
}

if (enrollForm) {
  enrollForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const regNo = (enrollRegNoInput?.value || '').trim().toUpperCase();
    const fullName = (enrollFullNameInput?.value || '').trim();
    const facultyId = enrollFacultySelect?.value ? Number(enrollFacultySelect.value) : null;
    const departmentId = enrollDepartmentSelect?.value ? Number(enrollDepartmentSelect.value) : null;
    const departmentName =
      enrollDepartmentSelect?.selectedOptions?.[0]?.textContent?.trim() || 'Student';
    const level = enrollLevelSelect?.value ? Number(enrollLevelSelect.value) : 100;

    const selectedCourseIds = Array.from(
      coursePickerList?.querySelectorAll('input[name="studentCourse"]:checked') || []
    ).map((input) => Number(input.value));

    if (!regNo || !fullName) {
      if (enrollStatus) enrollStatus.textContent = 'Please enter both Reg/Matric number and full name.';
      return;
    }

    try {
      const enrollRes = await fetch('/api/students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ regNo, fullName, department: departmentName }),
      });

      const enrollData = await enrollRes.json();
      if (!enrollRes.ok) {
        if (enrollStatus) enrollStatus.textContent = enrollData.error || 'Could not enroll student.';
        return;
      }

      const coursesRes = await fetch(`/api/students/${encodeURIComponent(regNo)}/courses`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          facultyId,
          departmentId,
          level,
          courseIds: selectedCourseIds,
        }),
      });

      const coursesData = await coursesRes.json();
      if (!coursesRes.ok) {
        if (enrollStatus) enrollStatus.textContent = coursesData.error || 'Could not save courses.';
        return;
      }

      const studentProfile = {
        reg_no: regNo,
        full_name: fullName,
        department: departmentName,
        department_name: departmentName,
        faculty_id: facultyId,
        department_id: departmentId,
        level,
      };

      saveStudentLocally(studentProfile);
      if (enrollStatus) enrollStatus.textContent = '';

      applyEnrolledState(studentProfile);
      showFeedback(
        `Saved profile for ${fullName} with ${coursesData.count ?? selectedCourseIds.length} course(s).`,
        'success'
      );
    } catch (err) {
      console.error('Enrollment error:', err);
      if (enrollStatus) enrollStatus.textContent = 'Network error while saving profile and courses.';
    }
  });
}

if (attendanceForm) {
  attendanceForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearFeedback();

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Checking location...';
    }

    const location = await getCurrentLocation();

    const payload = {
      regNo: (matricInput?.value || '').trim().toUpperCase(),
      fullName: (fullNameInput?.value || '').trim(),
      course: (courseSelect?.value || '').trim(),
      sessionType: (sessionTypeSelect?.value || '').trim(),
      classPin: (classPinInput?.value || '').trim(),
      confirmed: Boolean(confirmCheck?.checked),
      deviceId: getOrCreateDeviceId(),
      lat: location ? location.lat : null,
      lng: location ? location.lng : null,
      accuracy: location ? location.accuracy : null,
    };

    if (submitBtn) submitBtn.textContent = 'Marking Attendance...';

    try {
      const res = await fetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || 'Could not mark attendance.', 'error');
        return;
      }

      showFeedback(data.message || 'Attendance marked.', 'success');

      const saved = getSavedStudent();
      if (courseSelect) courseSelect.selectedIndex = 0;
      if (sessionTypeSelect) sessionTypeSelect.selectedIndex = 0;
      if (classPinInput) classPinInput.value = '';
      if (confirmCheck) confirmCheck.checked = false;

      if (saved && saved.reg_no === payload.regNo) {
        if (matricInput) matricInput.value = saved.reg_no;
        if (fullNameInput) fullNameInput.value = saved.full_name;
      } else {
        if (matricInput) matricInput.value = '';
        if (fullNameInput) fullNameInput.value = '';
      }

      await loadTodayAttendance();
      await loadAttendanceStats();
    } catch (err) {
      console.error('Attendance submit error:', err);
      showFeedback('Network error while saving attendance.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Mark Attendance';
      }
    }
  });
}

initRoleGate();

const initialStudent = getSavedStudent();
applyEnrolledState(initialStudent);
loadFaculties(initialStudent?.faculty_id || '');
loadAppConfig();
loadTodayAttendance();
loadAttendanceStats();
