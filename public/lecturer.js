const DRAFT_KEY = 'futes_lecturer_session_draft_v1';
const GPS_MAX_AGE_MS = 30 * 60 * 1000;

let capturedLat = null;
let capturedLng = null;
let capturedAccuracy = null;
let capturedAt = null;
let isRegisterMode = false;

const els = {
  feedback: document.getElementById('lec-feedback'),
  authPanel: document.getElementById('auth-panel'),
  dashboardPanel: document.getElementById('dashboard-panel'),
  sessionsCard: document.getElementById('sessions-card'),
  flagsCard: document.getElementById('flags-card'),
  deviceResetCard: document.getElementById('device-reset-card'),
  resetDeviceForm: document.getElementById('reset-device-form'),
  resetRegNoInput: document.getElementById('reset-reg-no'),
  resetDeviceBtn: document.getElementById('reset-device-btn'),
  resetDeviceResult: document.getElementById('reset-device-result'),
  authEmail: document.getElementById('auth-email'),
  authPassword: document.getElementById('auth-password'),
  registerFields: document.getElementById('register-fields'),
  authName: document.getElementById('auth-name'),
  authStaffId: document.getElementById('auth-staff-id'),
  authSubmitBtn: document.getElementById('auth-submit-btn'),
  toggleRegisterBtn: document.getElementById('toggle-register-btn'),
  lecWelcome: document.getElementById('lec-welcome'),
  lecMeta: document.getElementById('lec-meta'),
  logoutBtn: document.getElementById('logout-btn'),
  sessionForm: document.getElementById('session-form'),
  sessionCourse: document.getElementById('session-course'),
  sessionType: document.getElementById('session-type'),
  sessionDuration: document.getElementById('session-duration'),
  sessionRadius: document.getElementById('session-radius'),
  generatePinBtn: document.getElementById('generate-pin-btn'),
  activePinBox: document.getElementById('active-pin-box'),
  sessionsTbody: document.getElementById('sessions-tbody'),
  flagsTbody: document.getElementById('flags-tbody'),
};

function showFeedback(message, isError = false) {
  if (!els.feedback) return;
  els.feedback.textContent = message;
  els.feedback.classList.remove('hidden');
  els.feedback.dataset.error = isError ? 'true' : 'false';
}

function hideFeedback() {
  if (!els.feedback) return;
  els.feedback.textContent = '';
  els.feedback.classList.add('hidden');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isValidGps(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function getDraftInputs() {
  return [
    els.sessionCourse,
    els.sessionType,
    els.sessionDuration,
    els.sessionRadius,
  ].filter(Boolean);
}

function saveLecturerDraft() {
  const fields = {};
  for (const el of getDraftInputs()) {
    fields[el.id] = el.value;
  }

  const payload = {
    fields,
    gps: isValidGps(capturedLat, capturedLng)
      ? {
          lat: capturedLat,
          lng: capturedLng,
          accuracy: capturedAccuracy,
          capturedAt,
        }
      : null,
  };

  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

function restoreLecturerDraft() {
  let parsed = null;
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== 'object') return;

  const fields = parsed.fields && typeof parsed.fields === 'object' ? parsed.fields : {};
  for (const el of getDraftInputs()) {
    if (!(el.id in fields)) continue;
    const val = fields[el.id];
    if (val === undefined || val === null || val === '') continue;
    if (el.tagName === 'SELECT') {
      const hasOption = Array.from(el.options).some((opt) => opt.value === String(val));
      if (hasOption) el.value = String(val);
    } else {
      el.value = String(val);
    }
  }

  const gps = parsed.gps;
  if (gps && isValidGps(Number(gps.lat), Number(gps.lng))) {
    const ageMs = Date.now() - Number(gps.capturedAt || 0);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= GPS_MAX_AGE_MS) {
      capturedLat = Number(gps.lat);
      capturedLng = Number(gps.lng);
      capturedAccuracy = Number.isFinite(Number(gps.accuracy)) ? Number(gps.accuracy) : null;
      capturedAt = Number(gps.capturedAt);
    } else {
      clearCapturedGps();
    }
  }
}

function clearCapturedGps() {
  capturedLat = null;
  capturedLng = null;
  capturedAccuracy = null;
  capturedAt = null;
}

function clearLecturerDraft() {
  clearCapturedGps();
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Ignore
  }
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

function setAuthenticatedUI(lecturer) {
  const signedIn = Boolean(lecturer);
  els.authPanel?.classList.toggle('hidden', signedIn);
  els.dashboardPanel?.classList.toggle('hidden', !signedIn);
  els.sessionsCard?.classList.toggle('hidden', !signedIn);
  els.flagsCard?.classList.toggle('hidden', !signedIn);
  els.deviceResetCard?.classList.toggle('hidden', !signedIn);

  if (signedIn) {
    if (els.lecWelcome) els.lecWelcome.textContent = lecturer.full_name || 'Lecturer';
    if (els.lecMeta) {
      els.lecMeta.textContent = `${lecturer.email || ''} • ${lecturer.role || 'lecturer'}`;
    }
  }
}

function setRegisterMode(enabled) {
  isRegisterMode = enabled;
  els.registerFields?.classList.toggle('hidden', !enabled);
  if (els.authSubmitBtn) {
    els.authSubmitBtn.textContent = enabled ? 'Create Lecturer Account' : 'Sign In';
  }
  if (els.toggleRegisterBtn) {
    els.toggleRegisterBtn.textContent = enabled
      ? 'Already have an account? Sign in'
      : 'Need an account? Register lecturer';
  }
}

async function loadCourses() {
  if (!els.sessionCourse) return;
  const data = await apiJson('/api/courses');
  const courses = Array.isArray(data.courses) ? data.courses : [];
  els.sessionCourse.innerHTML =
    '<option value="">Select course</option>' +
    courses
      .map(
        (c) =>
          `<option value="${c.id}">${escapeHtml(c.code)} - ${escapeHtml(c.title)} (${escapeHtml(c.level)}L)</option>`
      )
      .join('');
  restoreLecturerDraft();
}

function formatExpiry(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function loadSessions() {
  if (!els.sessionsTbody) return;
  const data = await apiJson('/api/sessions');
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];

  if (!sessions.length) {
    els.sessionsTbody.innerHTML = '<tr><td colspan="7">No sessions created yet.</td></tr>';
    return;
  }

  els.sessionsTbody.innerHTML = sessions
    .map((s) => {
      const isOpen = Number(s.is_open) === 1;
      const gpsLocked = isOpen && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lng));
      const statusLabel = isOpen
        ? gpsLocked
          ? 'Open (GPS locked)'
          : 'Open'
        : 'Ended';
      const actionHtml = isOpen
        ? `<button type="button" class="link-btn" data-close-session="${s.id}">End Session</button>`
        : '—';

      return `
        <tr>
          <td>${escapeHtml(s.course_label || 'Course')}</td>
          <td>${escapeHtml(s.session_type)}</td>
          <td><code>${escapeHtml(s.pin)}</code></td>
          <td>${escapeHtml(s.radius_m)}m</td>
          <td>${escapeHtml(formatExpiry(s.expires_at))}</td>
          <td>${escapeHtml(statusLabel)}</td>
          <td>${actionHtml}</td>
        </tr>
      `;
    })
    .join('');
}

async function loadSecurityFlags() {
  if (!els.flagsTbody) return;
  const data = await apiJson('/api/security-flags');
  const flags = Array.isArray(data.flags) ? data.flags : [];

  if (!flags.length) {
    els.flagsTbody.innerHTML = '<tr><td colspan="3">No security flags recorded.</td></tr>';
    return;
  }

  els.flagsTbody.innerHTML = flags
    .map(
      (f) => `
        <tr>
          <td>${escapeHtml(f.reason)}</td>
          <td>${escapeHtml(f.details)}</td>
          <td>${escapeHtml(formatExpiry(f.created_at))}</td>
        </tr>
      `
    )
    .join('');
}

async function refreshDashboard() {
  await Promise.all([loadCourses(), loadSessions(), loadSecurityFlags()]);
}

function getFreshHallGps() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported on this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude);
        const lng = Number(pos.coords.longitude);
        const accuracy = Number(pos.coords.accuracy);
        if (!isValidGps(lat, lng)) {
          reject(new Error('Invalid GPS coordinates returned.'));
          return;
        }
        capturedLat = lat;
        capturedLng = lng;
        capturedAccuracy = Number.isFinite(accuracy) ? accuracy : null;
        capturedAt = Date.now();
        saveLecturerDraft();
        resolve({ lat, lng, accuracy: capturedAccuracy });
      },
      (err) => reject(new Error(err.message || 'Unable to read hall GPS location.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

async function handleAuthSubmit() {
  const email = String(els.authEmail?.value || '').trim();
  const password = String(els.authPassword?.value || '');

  try {
    hideFeedback();
    if (isRegisterMode) {
      const fullName = String(els.authName?.value || '').trim();
      const staffId = String(els.authStaffId?.value || '').trim();
      await apiJson('/api/lecturer/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, fullName, staffId }),
      });
    } else {
      await apiJson('/api/lecturer/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
    }

    if (els.authPassword) els.authPassword.value = '';
    const me = await apiJson('/api/lecturer/me');
    setAuthenticatedUI(me.lecturer);
    if (me.lecturer) {
      await refreshDashboard();
      showFeedback('Signed in. Ready to start today\'s session.');
    }
  } catch (err) {
    showFeedback(err.message, true);
  }
}

async function handleCreateSession(e) {
  e.preventDefault();
  const courseId = Number(els.sessionCourse?.value);
  const sessionType = String(els.sessionType?.value || 'Lecture').trim();
  const durationMinutes = Number(els.sessionDuration?.value || 15);
  const radiusM = Number(els.sessionRadius?.value || 80);

  if (!courseId) {
    showFeedback('Please select a course first.', true);
    return;
  }

  try {
    hideFeedback();
    if (els.generatePinBtn) els.generatePinBtn.disabled = true;
    showFeedback('Capturing hall GPS and locking PIN...');

    const gps = await getFreshHallGps();
    const created = await apiJson('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({
        courseId,
        sessionType,
        durationMinutes,
        radiusM,
        lat: gps.lat,
        lng: gps.lng,
      }),
    });

    if (els.activePinBox) {
      els.activePinBox.textContent = `Active PIN: ${created.pin} • Valid ${created.durationMinutes} min • ${created.radiusM}m hall lock`;
      els.activePinBox.classList.remove('hidden');
    }
    showFeedback('Session started. Click "End Session" in the table when class finishes.');
    await loadSessions();
  } catch (err) {
    showFeedback(err.message, true);
  } finally {
    if (els.generatePinBtn) els.generatePinBtn.disabled = false;
  }
}

async function handleCloseSession(sessionId) {
  try {
    const res = await apiJson(`/api/sessions/${sessionId}/close`, { method: 'POST' });
    if (res.clearClientDraft) {
      clearLecturerDraft();
    }
    if (els.activePinBox) {
      els.activePinBox.textContent = '';
      els.activePinBox.classList.add('hidden');
    }
    showFeedback('Session ended — hall GPS cleared. Ready for the next class.');
    await Promise.all([loadSessions(), loadSecurityFlags()]);
  } catch (err) {
    showFeedback(err.message, true);
  }
}

async function handleResetStudentDevice(rawRegNo) {
  const cleanRegNo = String(rawRegNo || '').trim().toUpperCase();
  if (!cleanRegNo) {
    showFeedback('Enter a student registration number first.', true);
    return;
  }

  try {
    hideFeedback();
    if (els.resetDeviceBtn) els.resetDeviceBtn.disabled = true;

    const data = await apiJson(
      `/api/lecturer/students/${encodeURIComponent(cleanRegNo)}/reset-device`,
      { method: 'POST' }
    );

    const msg = data.message || `Device binding reset for ${cleanRegNo}. Student can bind one new phone.`;
    if (els.resetDeviceResult) {
      els.resetDeviceResult.textContent = msg;
      els.resetDeviceResult.classList.remove('hidden');
    }
    showFeedback(msg);
    if (els.resetRegNoInput) els.resetRegNoInput.value = '';
  } catch (err) {
    if (els.resetDeviceResult) {
      els.resetDeviceResult.textContent = err.message;
      els.resetDeviceResult.classList.remove('hidden');
    }
    showFeedback(err.message, true);
  } finally {
    if (els.resetDeviceBtn) els.resetDeviceBtn.disabled = false;
  }
}

function bindEvents() {
  els.toggleRegisterBtn?.addEventListener('click', () => {
    hideFeedback();
    setRegisterMode(!isRegisterMode);
  });

  els.authSubmitBtn?.addEventListener('click', handleAuthSubmit);

  els.logoutBtn?.addEventListener('click', async () => {
    clearLecturerDraft();
    if (els.activePinBox) {
      els.activePinBox.textContent = '';
      els.activePinBox.classList.add('hidden');
    }
    if (els.resetDeviceResult) {
      els.resetDeviceResult.textContent = '';
      els.resetDeviceResult.classList.add('hidden');
    }
    await apiJson('/api/lecturer/logout', { method: 'POST' }).catch(() => {});
    setAuthenticatedUI(null);
    showFeedback('Signed out.');
  });

  for (const el of getDraftInputs()) {
    el.addEventListener('input', saveLecturerDraft);
    el.addEventListener('change', saveLecturerDraft);
  }

  els.sessionForm?.addEventListener('submit', handleCreateSession);

  els.resetDeviceForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    handleResetStudentDevice(els.resetRegNoInput?.value);
  });

  els.sessionsTbody?.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-session]');
    if (closeBtn) {
      handleCloseSession(Number(closeBtn.dataset.closeSession));
      return;
    }
    const resetBtn = e.target.closest('[data-reset-device]');
    if (resetBtn) {
      handleResetStudentDevice(resetBtn.dataset.resetDevice);
    }
  });
}

async function init() {
  bindEvents();
  restoreLecturerDraft();
  try {
    const me = await apiJson('/api/lecturer/me');
    setAuthenticatedUI(me.lecturer);
    if (me.lecturer) {
      await refreshDashboard();
    }
  } catch {
    setAuthenticatedUI(null);
  }
}

init();
