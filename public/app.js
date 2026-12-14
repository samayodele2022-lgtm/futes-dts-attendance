const ENROLLED_STORAGE_KEY = 'futes_dts_enrolled_student';

const attendanceForm = document.getElementById('attendance-form');
const matricInput = document.getElementById('matric-no');
const sessionTypeSelect = document.getElementById('session-type');
const fullNameInput = document.getElementById('full-name');
const courseSelect = document.getElementById('course');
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

const enrollSection = document.getElementById('enroll-section');
const enrollForm = document.getElementById('enroll-form');
const enrollRegNoInput = document.getElementById('enroll-reg-no');
const enrollFullNameInput = document.getElementById('enroll-full-name');
const enrollDepartmentInput = document.getElementById('enroll-department');
const enrollStatus = document.getElementById('enroll-status');

const enrolledBanner = document.getElementById('enrolled-banner');
const enrolledSummary = document.getElementById('enrolled-summary');
const changeStudentBtn = document.getElementById('change-student-btn');

let lookupTimer = null;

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

function applyEnrolledState(student) {
  if (student && student.reg_no && student.full_name) {
    if (enrollSection) enrollSection.classList.add('hidden');
    if (enrolledBanner && enrolledSummary) {
      enrolledSummary.textContent = `Enrolled as ${student.full_name} (${student.reg_no}) • ${student.department || 'Data Science'}`;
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
  } else {
    if (enrollSection) enrollSection.classList.remove('hidden');
    if (enrolledBanner) enrolledBanner.classList.add('hidden');
    if (matricInput) matricInput.readOnly = false;
    if (fullNameInput) fullNameInput.readOnly = false;
    if (lookupHint) {
      lookupHint.textContent = 'Type your Reg/Matric No. to auto-fill name';
    }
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
        lookupHint.textContent = `Verified: ${data.student.department || 'Data Science'}`;
      }
    }
  } catch (err) {
    console.error('Roster lookup error:', err);
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

    const payload = {
      regNo: (enrollRegNoInput?.value || '').trim().toUpperCase(),
      fullName: (enrollFullNameInput?.value || '').trim(),
      department: (enrollDepartmentInput?.value || 'Data Science').trim() || 'Data Science',
    };

    if (!payload.regNo || !payload.fullName) {
      if (enrollStatus) enrollStatus.textContent = 'Please enter both Reg/Matric number and full name.';
      return;
    }

    try {
      const res = await fetch('/api/students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        if (enrollStatus) enrollStatus.textContent = data.error || 'Could not enroll student.';
        return;
      }

      saveStudentLocally(data.student);
      enrollForm.reset();
      if (enrollDepartmentInput) enrollDepartmentInput.value = 'Data Science';
      if (enrollStatus) enrollStatus.textContent = '';

      if (matricInput) matricInput.value = data.student.reg_no;
      if (fullNameInput) fullNameInput.value = data.student.full_name;

      applyEnrolledState(data.student);
      showFeedback(data.message || 'Student enrolled successfully.', 'success');
    } catch (err) {
      console.error('Enrollment error:', err);
      if (enrollStatus) enrollStatus.textContent = 'Network error while enrolling student.';
    }
  });
}

if (attendanceForm) {
  attendanceForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearFeedback();

    const payload = {
      regNo: (matricInput?.value || '').trim().toUpperCase(),
      fullName: (fullNameInput?.value || '').trim(),
      course: (courseSelect?.value || '').trim(),
      sessionType: (sessionTypeSelect?.value || '').trim(),
      classPin: (classPinInput?.value || '').trim(),
      confirmed: Boolean(confirmCheck?.checked),
    };

    if (submitBtn) submitBtn.disabled = true;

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
    } catch (err) {
      console.error('Attendance submit error:', err);
      showFeedback('Network error while saving attendance.', 'error');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

applyEnrolledState(getSavedStudent());
loadAppConfig();
loadTodayAttendance();