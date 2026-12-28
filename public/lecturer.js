const authPanel = document.getElementById('auth-panel');
const registerFields = document.getElementById('register-fields');
const authEmail = document.getElementById('auth-email');
const authPassword = document.getElementById('auth-password');
const authName = document.getElementById('auth-name');
const authStaffId = document.getElementById('auth-staff-id');
const authSubmitBtn = document.getElementById('auth-submit-btn');
const toggleRegisterBtn = document.getElementById('toggle-register-btn');

const dashboardPanel = document.getElementById('dashboard-panel');
const sessionsCard = document.getElementById('sessions-card');
const flagsCard = document.getElementById('flags-card');
const lecWelcome = document.getElementById('lec-welcome');
const lecMeta = document.getElementById('lec-meta');
const logoutBtn = document.getElementById('logout-btn');

const sessionForm = document.getElementById('session-form');
const sessionCourse = document.getElementById('session-course');
const sessionType = document.getElementById('session-type');
const sessionDuration = document.getElementById('session-duration');
const sessionRadius = document.getElementById('session-radius');
const generatePinBtn = document.getElementById('generate-pin-btn');
const activePinBox = document.getElementById('active-pin-box');

const sessionsTbody = document.getElementById('sessions-tbody');
const flagsTbody = document.getElementById('flags-tbody');
const feedbackEl = document.getElementById('lec-feedback');

let isRegisterMode = false;

function showMsg(text, type = 'success') {
  feedbackEl.textContent = text;
  feedbackEl.className = `feedback-banner ${type}`;
  feedbackEl.classList.remove('hidden');
}

function escapeHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getFreshCoords() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported on this device.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
        }),
      (err) => reject(new Error(err.message || 'Could not read hall GPS location.')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });
}

toggleRegisterBtn.addEventListener('click', () => {
  isRegisterMode = !isRegisterMode;
  registerFields.classList.toggle('hidden', !isRegisterMode);
  authSubmitBtn.textContent = isRegisterMode ? 'Create Lecturer Account' : 'Sign In';
  toggleRegisterBtn.textContent = isRegisterMode
    ? 'Already have an account? Sign in'
    : 'Need an account? Register lecturer';
});

authSubmitBtn.addEventListener('click', async () => {
  const email = authEmail.value.trim();
  const password = authPassword.value;
  const endpoint = isRegisterMode ? '/api/lecturer/register' : '/api/lecturer/login';
  const payload = isRegisterMode
    ? {
        email,
        password,
        fullName: authName.value.trim(),
        staffId: authStaffId.value.trim(),
      }
    : { email, password };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    showMsg(data.error || 'Authentication failed.', 'error');
    return;
  }
  showMsg(data.message || 'Signed in.', 'success');
  await bootPortal();
});

logoutBtn.addEventListener('click', async () => {
  await fetch('/api/lecturer/logout', { method: 'POST' });
  authPanel.classList.remove('hidden');
  dashboardPanel.classList.add('hidden');
  sessionsCard.classList.add('hidden');
  flagsCard.classList.add('hidden');
  activePinBox.classList.add('hidden');
  showMsg('Signed out.', 'success');
});

async function loadCourses() {
  const res = await fetch('/api/courses');
  const data = await res.json();
  const courses = data.courses || [];
  sessionCourse.innerHTML = courses
    .map((c) => `<option value="${c.id}">${escapeHtml(c.code)} - ${escapeHtml(c.title)}</option>`)
    .join('');
}

async function loadSessionsAndFlags() {
  const [sRes, fRes] = await Promise.all([
    fetch('/api/sessions'),
    fetch('/api/security-flags'),
  ]);

  if (sRes.ok) {
    const sData = await sRes.json();
    const rows = sData.sessions || [];
    sessionsTbody.innerHTML = rows.length
      ? rows
          .map((s) => {
            const isExpired = s.expires_at && new Date(s.expires_at) < new Date();
            const status = !s.is_open ? 'Closed' : isExpired ? 'Expired' : 'Active';
            return `
              <tr>
                <td>${escapeHtml(s.course_label)}</td>
                <td>${escapeHtml(s.session_type)}</td>
                <td><strong>${escapeHtml(s.pin)}</strong></td>
                <td>${escapeHtml(s.radius_m)}m</td>
                <td>${escapeHtml(s.expires_at ? new Date(s.expires_at).toLocaleTimeString() : '-')}</td>
                <td>${status}</td>
                <td>${
                  s.is_open
                    ? `<button type="button" class="link-btn" onclick="closeSession(${s.id})">Close</button>`
                    : '-'
                }</td>
              </tr>
            `;
          })
          .join('')
      : '<tr><td colspan="7" class="empty-cell">No sessions yet.</td></tr>';
  }

  if (fRes.ok) {
    const fData = await fRes.json();
    const flags = fData.flags || [];
    flagsTbody.innerHTML = flags.length
      ? flags
          .map(
            (f) => `
              <tr>
                <td>${escapeHtml(f.reason)}</td>
                <td>${escapeHtml(f.details || '')}</td>
                <td>${escapeHtml(f.created_at || '')}</td>
              </tr>
            `
          )
          .join('')
      : '<tr><td colspan="3" class="empty-cell">No security flags recorded.</td></tr>';
  }
}

window.closeSession = async function closeSession(id) {
  const res = await fetch(`/api/sessions/${id}/close`, { method: 'POST' });
  if (res.ok) {
    showMsg('Session closed.', 'success');
    await loadSessionsAndFlags();
  }
};

sessionForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  generatePinBtn.disabled = true;
  generatePinBtn.textContent = 'Capturing hall GPS...';

  try {
    const coords = await getFreshCoords();
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        courseId: Number(sessionCourse.value),
        sessionType: sessionType.value,
        durationMinutes: Number(sessionDuration.value || 15),
        radiusM: Number(sessionRadius.value || 80),
        lat: coords.lat,
        lng: coords.lng,
        accuracyM: coords.accuracy,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      showMsg(data.error || 'Could not generate PIN.', 'error');
      return;
    }

    activePinBox.textContent = `Class PIN: ${data.pin} • Radius: ${data.radiusM}m • Valid for ${data.durationMinutes} min`;
    activePinBox.className = 'feedback-banner success';
    activePinBox.classList.remove('hidden');
    await loadSessionsAndFlags();
  } catch (err) {
    showMsg(err.message || 'Location error.', 'error');
  } finally {
    generatePinBtn.disabled = false;
    generatePinBtn.textContent = 'Capture Hall GPS & Generate PIN';
  }
});

async function bootPortal() {
  const res = await fetch('/api/lecturer/me');
  if (!res.ok) return;
  const data = await res.json();
  if (!data.lecturer) return;

  authPanel.classList.add('hidden');
  dashboardPanel.classList.remove('hidden');
  sessionsCard.classList.remove('hidden');
  flagsCard.classList.remove('hidden');

  lecWelcome.textContent = `Welcome, ${data.lecturer.full_name}`;
  lecMeta.textContent = `${data.lecturer.email} • ${data.lecturer.role}`;

  await loadCourses();
  await loadSessionsAndFlags();
}

bootPortal();
