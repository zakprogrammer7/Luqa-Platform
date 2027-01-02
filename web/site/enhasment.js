// LUQA: sign-in, students, their files review page, the upload to OneDrive, and the actions page.
// Plain JavaScript. The data comes from the same API and the same browser extension as before.
import { DrivePlan, cleanFolderName, splitLinks } from './drive-plan.model.js';
import { ar } from './ar.js';
import { hasStudentWork, mountStudentWork } from './student-work.js';
import { mountPortfolio, portfolioFieldHints } from './portfolio.js';

const root = document.getElementById('enhasment-main');
const actionsRoot = document.getElementById('actions-main');
const studentsHome = root.parentElement;
const adminsRoot = document.getElementById('admins-main');
const LIST_STATE_KEY = 'students-list-state';
// The installed browser extension only answers to this name, so it stays as it was.
const APP_SOURCE = 'lujproj-angular';
const BRIDGE_SOURCE = 'qrta-extension-bridge';

// ── Small helpers ───────────────────────────────────────
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function t(key, params = {}) {
  let value = Object.hasOwn(ar, key) ? ar[key] : key;
  for (const [name, replacement] of Object.entries(params)) value = value.split(`{${name}}`).join(String(replacement));
  return value;
}
const T = (key, params) => esc(t(key, params));
const money = (value) => Number(value ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const initial = (name) => esc(name.trim().charAt(0).toUpperCase());
const isHttp = (url) => /^https?:\/\//i.test(url ?? '');
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const errorBox = (message) => (message ? `<div class="en-error" role="alert">${T(message)}</div>` : '');

function formatDuration(totalSeconds) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
}

function saveBlob(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

// ── API ─────────────────────────────────────────────────
async function api(method, path, body, { fallback = '', blob = false } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Cannot reach the API. Check that the backend is running.');
  }
  if (response.status === 401) {
    showSignIn('login', 'Your session ended. Sign in again.');
    throw new Error('Your session ended. Sign in again.');
  }
  if (response.status === 403) {
    void refreshAccess();
    throw new Error('You do not have permission for this.');
  }
  if (response.status === 429) throw new Error('Too many tries. Wait a minute, then try again.');
  if (!response.ok) throw new Error(await errorMessage(response, fallback));
  if (response.status === 204) return null;
  if (blob) return response.blob();
  try {
    return await response.json();
  } catch {
    throw new Error(fallback);
  }
}

async function errorMessage(response, fallback) {
  const body = await response.json().catch(() => null);
  if (typeof body?.message === 'string') return body.message;
  if (typeof body?.detail === 'string') return body.detail;
  const first = Object.values(body?.errors ?? {}).flat().find((item) => typeof item === 'string');
  return first ?? fallback;
}

const loadStudent = (id) => api('GET', `/students/${id}`, undefined, { fallback: 'Student information could not be loaded.' });
// The procedures in the database. The one with this code is finished by the upload to OneDrive.
const ASSESSMENT = 'assessment';
const isPortfolio = procedure => procedure?.name === 'إنشاء مهمة الإنجاز';
let procedures = [];
async function loadProcedures() {
  procedures = await api('GET', '/procedures', undefined, { fallback: 'The procedures could not be loaded.' });
  return procedures;
}
const markDone = (studentId, procedureId) => api('PUT', `/students/${studentId}/procedures/${procedureId}`, undefined, { fallback: 'The procedure could not be marked as done.' });
async function downloadStudentPdf(student) {
  saveBlob(await api('GET', `/students/${student.id}/pdf`, undefined, { blob: true, fallback: 'The PDF could not be downloaded.' }), `${student.name}.pdf`);
}

// ── Copying a student's information for WhatsApp ────────
// Notes and balance are left out on purpose.
const COPIED_FIELDS = [
  ['الرقم الأكاديمي', 'academicId'], ['المعلم', 'teacherName'], ['اسم المستخدم', 'username'],
  ['كلمة المرور', 'password'], ['الإيميل', 'email'], ['الملفات', 'filesFolderUrl'],
];
export function formatStudentText(student) {
  const blocks = COPIED_FIELDS.map(([label, field]) => [label, String(student[field] ?? '')])
    .filter(([, value]) => value.trim()).map(([label, value]) => `*${label}*\n${value}`);
  return [`*${student.name.trim()}*`, ...blocks].join('\n\n');
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Some browsers refuse the clipboard API, so copy a selected, hidden text box.
    const previousFocus = document.activeElement;
    const box = document.createElement('textarea');
    box.value = text;
    box.readOnly = true;
    box.style.cssText = 'position:fixed;top:0;opacity:0;';
    document.body.append(box);
    box.select();
    const copied = document.execCommand?.('copy') ?? false;
    box.remove();
    previousFocus?.focus?.();
    return copied;
  }
}

// ── Dialogs ─────────────────────────────────────────────
function openDialog(html) {
  const previousFocus = document.activeElement;
  const overlay = document.createElement('div');
  overlay.className = 'ov open';
  overlay.innerHTML = html;
  const close = () => {
    if (overlay.dataset.busy) return;
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    previousFocus?.focus?.();
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', (event) => { if (event.target.closest('[data-close]')) close(); });
  document.body.append(overlay);
  overlay.querySelector('input,button:not(.mclose)')?.focus();
  return { overlay, close };
}

// ── Student form, shared by "add" and "edit" ────────────
const field = (label, name, { value = '', type = 'text', required = false, attrs = '', note = '', wide = false } = {}) => `
  <div class="fr${wide ? ' en-wide' : ''}"><label for="en-${name}">${T(label)}${required ? ' <span class="en-req" aria-hidden="true">*</span>' : ''}</label>
  ${type === 'textarea'
    ? `<textarea id="en-${name}" name="${name}" rows="3" dir="auto" maxlength="4000" ${attrs}>${esc(value)}</textarea>`
    : `<input id="en-${name}" name="${name}" type="${type}" value="${esc(value)}" ${required ? 'required' : ''} ${attrs || 'dir="auto"'}>`}
  ${note}</div>`;

function studentFields(student) {
  const editing = !!student;
  return `<div class="fgrid">
    ${field(editing ? 'Full name' : 'Name', 'name', { value: student?.name, required: true })}
    ${field('Username', 'username', { value: student?.username, required: true })}
    ${field('Academic ID', 'academicId', { value: student?.academicId, required: true })}
    ${field('Email', 'email', { value: student?.email, type: 'email', required: true, attrs: 'dir="ltr"' })}
    ${field(editing ? 'New password' : 'Password', 'password', {
      type: 'password', required: !editing, attrs: 'dir="ltr" minlength="8" autocomplete="new-password"',
      note: `<small>${T(editing ? 'Leave blank to keep the current password. Password is stored as plain text.' : 'Password is stored as plain text.')}</small>`,
    })}
    ${field('Teacher name', 'teacherName', { value: student?.teacherName })}
    ${field(editing ? 'Amount to add to balance' : 'Balance', 'balance', {
      value: 0, type: 'number', required: true, attrs: 'dir="ltr" min="0" step="0.01"',
      note: editing ? `<small id="en-balance-sum" dir="ltr"></small>` : '',
    })}
    ${field('Files folder URL', 'filesFolderUrl', { value: student?.filesFolderUrl, type: 'url', attrs: 'dir="ltr"' })}
    ${field('رابط Google Drive', 'googleDriveUrl', { value: student?.googleDriveUrl, type: 'url', attrs: 'dir="ltr" maxlength="2048"' })}
    ${field('المؤهلات', 'qualifications', { value: student?.qualifications, type: 'textarea', attrs: 'aria-describedby="en-hint-qualifications"',
      note: `<small id="en-hint-qualifications">${portfolioFieldHints.qualifications}</small>` })}
    ${field('الخبرات', 'experiences', { value: student?.experiences, type: 'textarea', attrs: 'aria-describedby="en-hint-experiences"',
      note: `<small id="en-hint-experiences">${portfolioFieldHints.experiences}</small>` })}
    ${field('الدورات', 'courses', { value: student?.courses, type: 'textarea', attrs: 'aria-describedby="en-hint-courses"',
      note: `<small id="en-hint-courses">${portfolioFieldHints.courses}</small>` })}
    ${field('Notes', 'notes', { value: student?.notes, type: 'textarea', wide: true })}
  </div>`;
}
const readForm = (form) => ({ ...Object.fromEntries(new FormData(form)), balance: Number(form.elements.balance.value) || 0 });

// ── Pages ───────────────────────────────────────────────
// #/students, #/students/5, #/students/5/drive-plan, #/actions, and the same student pages for a procedure: #/actions/2/students/5
let page = { name: '', id: null, procedureId: null, base: '#/students', back: '#/students' };
let visit = 0;

function route() {
  if (!signedIn) return;
  if (location.hash === '#/admins' && session.isBase) { openAdminsPage(); return; }
  const match = /^#(?:\/actions\/(\d+))?\/students(?:\/(\d+)(\/(?:drive-plan|portfolio|work))?)?$/.exec(location.hash);
  const action = location.hash === '#/actions' || !!(match?.[1] && match[2]);
  const id = match?.[2] ? Number(match[2]) : null;
  const procedureId = action && match ? Number(match[1]) : null;
  if (['/portfolio', '/work'].includes(match?.[3]) && !action) { go(`#/students/${id}`); return; }
  if (!can(action ? 'procedures' : 'students')) { openFirstPage(); return; }
  page = { name: match?.[3] ? (match[3] === '/drive-plan' ? 'plan' : match[3].slice(1)) : id ? 'student' : action ? 'actions' : 'students', id, procedureId, base: action ? `#/actions/${procedureId}/students` : '#/students', back: action ? '#/actions' : '#/students' };
  visit++;
  document.querySelectorAll('.ov[data-en]').forEach((item) => item.remove());
  const tab = action ? 'pg-reports' : 'pg-management';
  showPage(tab);
  // The student pages are the same in both tabs, so one place moves between them.
  (action ? actionsRoot.parentElement : studentsHome).append(root);
  root.hidden = page.name === 'actions';
  actionsRoot.hidden = page.name !== 'actions';
  setSubActive(tab);
  root.scrollTop = 0;
  actionsRoot.scrollTop = 0;
  if (page.name === 'actions') openActionsPage();
  else if (page.name === 'plan') openPlanPage();
  else if (['student', 'portfolio', 'work'].includes(page.name)) openStudentPage();
  else openStudentsPage();
}
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

// ── Students list ───────────────────────────────────────
const list = { students: [], searchTerm: '', first: 0, rows: 10, loading: true, error: '', pdfId: null };
try {
  // Only the view is kept for this browser tab; the students always come from the API.
  const saved = JSON.parse(sessionStorage.getItem(LIST_STATE_KEY) ?? 'null');
  if (typeof saved?.searchTerm === 'string') list.searchTerm = saved.searchTerm;
  if ([10, 25, 50, 100].includes(saved?.rows)) list.rows = saved.rows;
  if (Number.isInteger(saved?.first) && saved.first > 0) list.first = saved.first;
} catch { /* The list opens on the first page. */ }

function searchStudents(students, term) {
  const query = term.trim().toLocaleLowerCase();
  return query ? students.filter((item) => [item.name, item.username, item.academicId].some((value) => (value ?? '').toLocaleLowerCase().includes(query))) : students;
}
const filteredStudents = () => searchStudents(list.students, list.searchTerm);
function saveListState() {
  try {
    sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify({ searchTerm: list.searchTerm, first: list.first, rows: list.rows }));
  } catch { /* Not needed. */ }
}
/** Moves to the last existing page when the current one no longer has students. */
function keepPageInRange() {
  const last = Math.max(0, Math.ceil(filteredStudents().length / list.rows) - 1);
  list.first = Math.min(Math.floor(list.first / list.rows), last) * list.rows;
  saveListState();
}

async function openStudentsPage() {
  const mine = visit;
  list.loading = true;
  list.error = '';
  root.innerHTML = `
    <div class="ph">

    <div><h1>${T('Students')}</h1><p>${T('Select a student to manage their profile, files, and tasks.')}</p></div>
    <div style="
        display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 10px;
">
   

      <div class="ph-actions"><button class="btn btn-g" data-act="add">+ ${T('Add student')}</button></div>

      <div class="ph-actions"><button class="btn btn-g" id="backupBtn" class="btn-backup" onclick="downloadBackup()">  ${T('Backup')}</button></div>


      <div class="ph-actions ">
      <input type="file" id="restoreFile" accept=".sql,.dump,.backup" style="display:none" onchange="restoreDatabase(event)" />
      <div class=ph-actions>
      <button id="restoreBtn" class="btn-restore btn btn-g" onclick="document.getElementById('restoreFile').click()">
  ${T('Restore')}
</button>

      
      </div>

      
      
      </div>
 </div>
      </div>
    <div class="tb"><input type="text" id="en-search" value="${esc(list.searchTerm)}" placeholder="${T('Search by name, username, or academic ID')}" aria-label="${T('Search by name, username, or academic ID')}">
      <span class="b b-t" id="en-count"></span></div>
    <div id="en-list"></div>`;
  drawList();
  try {
    const students = await api('GET', '/students', undefined, { fallback: 'Students could not be loaded.' });
    if (mine !== visit) return;
    list.students = students;
    keepPageInRange();
  } catch (error) {
    if (mine !== visit) return;
    list.error = error.message;
  }
  list.loading = false;
  drawList();
}

function drawList() {
  const box = document.getElementById('en-list');
  if (!box) return;
  const found = filteredStudents();
  document.getElementById('en-count').textContent = list.loading ? '' : t('{count} students', { count: found.length });
  if (list.loading) { box.innerHTML = `<p class="en-empty" role="status">${T('Loading students...')}</p>`; return; }
  const shown = found.slice(list.first, list.first + list.rows);
  const pages = Math.max(1, Math.ceil(found.length / list.rows));
  const current = Math.floor(list.first / list.rows);
  const from = Math.max(0, Math.min(current - 2, pages - 5));
  const numbers = Array.from({ length: Math.min(5, pages) }, (_, index) => from + index);
  const disabled = list.pdfId !== null ? 'disabled' : '';
  box.innerHTML = errorBox(list.error) + (list.error && !list.students.length ? '' : `
    <div class="tbl-wrap"><div class="en-scroll"><table class="tbl"><thead><tr>
      <th>${T('Name')}</th><th>${T('Username')}</th><th>${T('Academic ID')}</th><th>${T('Files link')}</th><th>${T('Teacher')}</th><th>${T('Balance')}</th><th>${T('Actions')}</th></tr></thead><tbody>
      ${shown.map((item) => `<tr>
        <td><a class="en-name" href="#/students/${item.id}" aria-label="${T('Open student profile: {name}', { name: item.name })}"><span class="en-av" aria-hidden="true">${initial(item.name)}</span><b dir="auto">${esc(item.name)}</b></a></td>
        <td><bdi>${esc(item.username)}</bdi></td>
        <td>${item.academicId ? `<bdi>${esc(item.academicId)}</bdi>` : T('Not set')}</td>
        <td>${isHttp(item.filesFolderUrl) ? `<a class="en-link" href="${esc(item.filesFolderUrl)}" target="_blank" rel="noopener" dir="ltr" title="${esc(item.filesFolderUrl)}">${esc(item.filesFolderUrl)}</a>` : T('Not set')}</td>
        <td dir="auto">${item.teacherName ? esc(item.teacherName) : T('Not assigned')}</td>
        <td><bdi>${money(item.balance)}</bdi></td>
        <td><div class="row-acts">
          <button data-act="copy" data-id="${item.id}" aria-label="${T('Copy information: {name}', { name: item.name })}">${T('Copy')}</button>
          <button data-act="list-pdf" data-id="${item.id}" ${disabled} aria-label="${T('Download PDF: {name}', { name: item.name })}">${list.pdfId === item.id ? '…' : 'PDF'}</button>
          <button class="en-del" data-act="delete" data-id="${item.id}" aria-label="${T('Delete {name}', { name: item.name })}">${T('Delete')}</button>
        </div></td></tr>`).join('') || `<tr><td colspan="7" class="en-empty">${T(list.students.length ? 'No students match your search.' : 'No students have been added.')}</td></tr>`}
    </tbody></table></div>
    <div class="pag-wrap">
      <span class="pag-info">${T('{first} - {last} of {totalRecords}', { first: found.length ? list.first + 1 : 0, last: list.first + shown.length, totalRecords: found.length })}</span>
      <div class="pag-btns">
        <button class="pag-btn" data-act="page" data-page="${current - 1}" ${current ? '' : 'disabled'} aria-label="${T('Previous page')}">›</button>
        ${numbers.map((n) => `<button class="pag-btn ${n === current ? 'active' : ''}" data-act="page" data-page="${n}" ${n === current ? 'aria-current="page"' : ''}>${n + 1}</button>`).join('')}
        <button class="pag-btn" data-act="page" data-page="${current + 1}" ${current < pages - 1 ? '' : 'disabled'} aria-label="${T('Next page')}">‹</button>
      </div>
      <label class="pag-size">${T('Rows per page')} <select id="en-rows">${[10, 25, 50, 100].map((n) => `<option ${n === list.rows ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    </div></div>`);
}

function openAddDialog() {
  const { overlay, close } = openDialog(`<form class="modal wide" role="dialog" aria-modal="true" aria-label="${T('Add student')}">
    <div class="mhdr"><h2>${T('Add student')}</h2><button type="button" class="mclose" data-close aria-label="${T('Close')}">✕</button></div>
    <div class="mbody">${studentFields(null)}</div>
    <div class="mftr"><button type="button" class="btn btn-gh" data-close>${T('Cancel')}</button><button class="btn btn-g" type="submit">${T('Create student')}</button></div></form>`);
  overlay.dataset.en = '1';
  overlay.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (overlay.dataset.busy) return;
    overlay.dataset.busy = '1';
    const button = event.target.querySelector('[type=submit]');
    button.disabled = true;
    try {
      const student = await api('POST', '/students', readForm(event.target), { fallback: 'The student could not be created.' });
      list.students = [student, ...list.students];
      list.first = 0;
      saveListState();
      delete overlay.dataset.busy;
      close();
      drawList();
      toast.success(T('Student added'), esc(student.name));
    } catch (error) {
      toast.error('تعذّرت إضافة الطالب', T(error.message));
    } finally {
      delete overlay.dataset.busy;
      button.disabled = false;
    }
  });
}

function openDeleteDialog(student) {
  const { overlay, close } = openDialog(`<div class="cdlg" role="dialog" aria-modal="true" aria-label="${T('Delete student')}">
    <div class="ch"><h3>${T('Delete student')}</h3><p>${T('Delete {name} and all of their files and tasks? This cannot be undone.', { name: student.name })}</p></div>
    <div class="cf"><button class="btn btn-gh" data-close>${T('Cancel')}</button><button class="btn btn-r" data-ok>${T('Delete student')}</button></div></div>`);
  overlay.dataset.en = '1';
  const button = overlay.querySelector('[data-ok]');
  button.addEventListener('click', async () => {
    overlay.dataset.busy = '1';
    button.disabled = true;
    try {
      await api('DELETE', `/students/${student.id}`, undefined, { fallback: 'The student could not be deleted.' });
      list.students = list.students.filter((item) => item.id !== student.id);
      keepPageInRange();
      delete overlay.dataset.busy;
      close();
      drawList();
      toast.success(T('Student deleted'), esc(student.name));
    } catch (error) {
      toast.error('تعذّر حذف الطالب', T(error.message));
    } finally {
      delete overlay.dataset.busy;
      button.disabled = false;
    }
  });
}

// ── Student page ────────────────────────────────────────
let profile = { student: null, editing: false, pdfBusy: false, pdfError: '' };

const backLink = (href, label) => `<a class="en-back" href="${href}"><span aria-hidden="true">→</span> ${T(label)}</a>`;
function loadFailed(message) {
  root.innerHTML = `<div class="card en-center"><h1>${T('Unable to load student')}</h1>${errorBox(message)}<a href="${page.back}">${T(page.back === '#/actions' ? 'Back to actions' : 'Return to students')}</a></div>`;
}

async function openStudentPage() {
  const mine = visit;
  profile = { student: null, editing: false, pdfBusy: false, pdfError: '' };
  root.innerHTML = `<p class="en-empty" role="status">${T('Loading student...')}</p>`;
  try {
    const [student] = await Promise.all([loadStudent(page.id), loadProcedures()]);
    if (mine !== visit) return;
    profile.student = student;
    if (page.name === 'portfolio') {
      if (!isPortfolio(procedures.find(item => item.id === page.procedureId))) {
        go(`${page.base}/${page.id}`);
        return;
      }
      root.innerHTML = `${backLink(`${page.base}/${page.id}`, 'العودة إلى بطاقة الطالب')}
        <div id="portfolio-main"></div>`;
      mountPortfolio(root.querySelector('#portfolio-main'), student);
    } else if (page.name === 'work') {
      const procedure = procedures.find(item => item.id === page.procedureId);
      if (!hasStudentWork(procedure)) { go(`${page.base}/${page.id}`); return; }
      root.innerHTML = `${backLink('#/actions', 'Back to actions')}<div id="student-work-main" dir="rtl"></div>`;
      mountStudentWork(root.querySelector('#student-work-main'), student, procedure,
        procedures.find(item => item.code === ASSESSMENT), {
          api, esc, saveBlob, copyText, articleId: procedures.find(item => item.code === 'article')?.id, complete: () => markDone(student.id, procedure.id)
        });
    } else drawStudent();
  } catch (error) {
    if (mine === visit) loadFailed(error.message);
  }
}

function drawStudent() {
  const student = profile.student;
  const procedure = procedures.find((item) => item.id === page.procedureId);
  const done = procedures.filter((item) => student.procedureIds.includes(item.id));
  // Collecting files belongs to the assessment; another procedure does not need it.
  const canImport = procedure?.code === ASSESSMENT;
  const info = [
    ['Academic ID', student.academicId || t('Not set')], ['Teacher', student.teacherName || t('Not assigned')],
    ['Email address', student.email], ['Username', student.username], ['Password', student.password],
    ['Balance', money(student.balance)], ['Files folder URL', student.filesFolderUrl || t('Not set')],
    ['رابط Google Drive', student.googleDriveUrl || t('Not set')],
    ['المؤهلات', student.qualifications || t('Not set')], ['الخبرات', student.experiences || t('Not set')],
    ['الدورات', student.courses || t('Not set')],
  ];
  root.innerHTML = `${backLink(page.back, page.back === '#/actions' ? 'Back to actions' : 'Back to students')}
    <div class="card en-head"><span class="en-av en-av-big" aria-hidden="true">${initial(student.name)}</span>
      <div class="en-grow"><h1 dir="auto">${esc(student.name)}</h1><p><bdi>${esc(student.email)}</bdi></p></div>
      <div class="kpi en-balance"><div class="kv"><bdi>${money(student.balance)}</bdi></div><div class="kl">${T('Balance')}</div></div></div>
    ${procedure ? `<div class="card en-procedure"><div class="en-grow"><b dir="auto">${esc(procedure.name)}</b>
        ${done.includes(procedure) ? '' : `<p>${procedure.code === ASSESSMENT ? 'يُسجَّل كمُنجز وحده بعد رفع الملفات وأداة التقييم إلى Drive.' : 'عند الانتهاء من هذا الإجراء لهذا الطالب، اضغط «تم الإنجاز».'}</p>`}</div>
        ${hasStudentWork(procedure) ? `<a class="btn btn-n" href="${page.base}/${student.id}/work">فتح الإجراء</a>` : ''}
        ${isPortfolio(procedure) ? `<a class="btn btn-n" href="${page.base}/${student.id}/portfolio">فتح ملف الإنجاز</a>` : ''}
        ${done.includes(procedure) ? '<span class="b b-g">✓ مُنجز</span>' : procedure.code === ASSESSMENT ? '' : '<button class="btn btn-g" data-act="done">تم الإنجاز</button>'}</div>` : ''}
    <div class="en-acts">
      ${canImport ? `<button class="btn btn-g" data-act="import">${T('Download files to Drive')}</button>` : ''}
      ${!page.procedureId ? `<button class="btn btn-gh" data-act="copy-profile">${T('Copy')}</button>` : ''}
      ${profile.editing || !can('students') ? '' : `<button class="btn btn-gh" data-act="edit">${T('Edit information')}</button>`}
      <button class="btn btn-gh" data-act="pdf" ${profile.pdfBusy ? 'disabled' : ''}>${page.procedureId ? T('Download PDF') : 'طباعة (PDF)'}</button>
    </div>
    ${errorBox(profile.pdfError)}
    ${canImport ? '<div id="en-run" aria-live="polite"></div>' : ''}
    ${profile.editing ? `<form class="card" id="en-edit">
        <p class="en-hint">${T('Fields marked with')} <span class="en-req">*</span> ${T('are required.')}</p>
        ${studentFields(student)}
        <fieldset class="en-checks"><legend>الإجراءات المنجزة لهذا الطالب</legend>${procedures.map((item) => `
          <label class="ms-opt"><input type="checkbox" data-procedure="${item.id}" ${student.procedureIds.includes(item.id) ? 'checked' : ''}> <span dir="auto">${esc(item.name)}</span></label>`).join('')}</fieldset>
        <div class="mftr"><button type="button" class="btn btn-gh" data-act="cancel-edit">${T('Cancel')}</button><button type="submit" class="btn btn-g">${T('Save changes')}</button></div></form>`
    : `<div class="en-info">${info.map(([label, value]) => `<div class="card"><span>${T(label)}</span><strong><bdi>${esc(value)}</bdi></strong></div>`).join('')}
      <div class="card en-wide"><span>الإجراءات المنجزة</span><div class="en-done">${done.map((item) => `<span class="b b-g" dir="auto">✓ ${esc(item.name)}</span>`).join('') || '<strong>لا يوجد</strong>'}</div></div>
      <div class="card en-wide"><span>${T('Notes')}</span><strong class="en-notes" dir="auto">${student.notes ? esc(student.notes) : T('No notes')}</strong></div></div>`}`;
  if (profile.editing) {
    document.getElementById('en-edit').addEventListener('submit', saveStudent);
    drawBalanceSum();
  }
  drawRun(true);
}

function drawBalanceSum() {
  const sum = document.getElementById('en-balance-sum');
  if (!sum) return;
  const added = Number(document.getElementById('en-balance').value) || 0;
  sum.innerHTML = `${money(profile.student.balance)} + ${money(added)} = <b>${money(profile.student.balance + added)}</b>`;
}

async function saveStudent(event) {
  event.preventDefault();
  const form = event.target;
  const mine = visit;
  const button = form.querySelector('[type=submit]');
  if (button.disabled) return;
  const { balance, password, ...changes } = readForm(form);
  // The box holds the amount to add; the API takes the new total. Cents avoid 0.1 + 0.2 errors.
  changes.balance = Math.round((profile.student.balance + balance) * 100) / 100;
  if (password) changes.password = password;
  changes.procedureIds = [...form.querySelectorAll('[data-procedure]:checked')].map((box) => Number(box.dataset.procedure));
  button.disabled = true;
  try {
    const updated = await api('PUT', `/students/${profile.student.id}`, changes, { fallback: 'Student information could not be saved.' });
    if (mine !== visit) return;
    Object.assign(profile, { student: updated, editing: false });
    drawStudent();
    toast.success(T('Student information saved.'), esc(updated.name));
  } catch (error) {
    if (mine !== visit) return;
    toast.error('تعذّر حفظ معلومات الطالب', T(error.message));
    button.disabled = false;
  }
}

async function finishProcedure() {
  const mine = visit;
  const button = root.querySelector('[data-act=done]');
  const procedure = procedures.find((item) => item.id === page.procedureId);
  button.disabled = true;
  try {
    const student = await markDone(page.id, procedure.id);
    toast.success(esc(procedure.name), `تم الإنجاز للطالب: ${esc(student.name)}`);
    if (mine === visit) go('#/actions');
  } catch (error) {
    if (mine !== visit) return;
    toast.error('تم الإنجاز', T(error.message));
    button.disabled = false;
  }
}

async function pdfFromProfile() {
  const mine = visit;
  const student = profile.student;
  const button = root.querySelector('[data-act=pdf]');
  button.disabled = true;
  try {
    await downloadStudentPdf(student);
  } catch (error) {
    if (mine === visit) toast.error(T('Download PDF'), T(error.message));
  }
  if (mine === visit) root.querySelector('[data-act=pdf]')?.removeAttribute('disabled');
}

// ── Collecting and uploading through the browser extension ──
// One run at a time. It belongs to its student and goes on while other pages are open.
const store = { studentId: null, plan: null };
let run = null;

function startRun(student, request, { isUpload = false, fast = false } = {}) {
  if (run?.active) {
    if (run.student.id !== student.id) toast.warning(T("Another student's import is running. Wait until it finishes."), esc(run.student.name));
    return false;
  }
  const current = run = {
    student, isUpload, fast, requestId: newId(), active: true, cancelling: false, status: 'Preparing assignment import...', error: '',
    percent: 0, completed: 0, total: 0, startedAt: Date.now(), elapsed: 0, sharedUrl: '', sharedSaved: false, copied: false, planReady: false,
  };
  current.timer = setInterval(() => { tick(current); drawRun(); }, 1000);
  window.postMessage({ source: APP_SOURCE, ...request, requestId: current.requestId }, window.location.origin);
  current.handshake = setTimeout(() => {
    endRun(current);
    current.status = 'Import failed.';
    current.error = 'The QRTA browser extension is not available. Install it and reload the page.';
    drawRun();
  }, 2000);
  drawRun();
  return true;
}
function tick(current) { current.elapsed = Math.floor((Date.now() - current.startedAt) / 1000); }
function endRun(current) {
  clearTimeout(current.handshake);
  clearInterval(current.timer);
  tick(current);
  current.active = false;
  current.requestId = '';
}

window.addEventListener('message', (event) => {
  const message = event.data;
  if (event.source !== window || event.origin !== window.location.origin || message?.source !== BRIDGE_SOURCE) return;
  const current = run;
  if (!current?.requestId || message.requestId !== current.requestId) return;

  if (message.type === 'accepted') { clearTimeout(current.handshake); return; }
  if (message.type === 'progress') {
    const numbers = [message.completed, message.total, message.overallCompleted, message.overallTotal];
    if (!['collect', 'upload'].includes(message.stage) || numbers.some((n) => typeof n !== 'number') || message.total < 1 || message.overallTotal < 1) return;
    clearTimeout(current.handshake);
    current.completed = message.completed;
    current.total = message.total;
    current.status = message.stage === 'collect' ? 'Reading assignment submissions...' : 'Uploading files to OneDrive...';
    current.percent = Math.floor(Math.min(1, Math.max(0, message.overallCompleted / message.overallTotal)) * 100);
    tick(current);
    drawRun();
    return;
  }
  if (message.type === 'stopping') {
    current.cancelling = true;
    current.status = 'Stop requested. Finishing the current upload...';
    drawRun();
    return;
  }
  if (!['plan', 'complete', 'failed', 'cancelled'].includes(message.type)) return;

  endRun(current);
  // A stopped upload can be tried again, so its files are still worth keeping.
  if (current.isUpload && message.type !== 'complete') current.planReady = true;
  if (message.type === 'failed') {
    current.status = 'Import failed.';
    current.error = typeof message.error === 'string' ? message.error : 'QRTA assignment import failed.';
  } else if (message.type === 'cancelled') {
    current.status = 'Import cancelled.';
  } else if (message.type === 'plan') {
    store.studentId = current.student.id;
    store.plan = message.plan ? DrivePlan.from(message.plan) : null;
    resetPlanView();
    current.planReady = !!store.plan;
    current.status = 'Review the structure, then upload it to Drive.';
    if (store.plan && page.name === 'student' && page.id === current.student.id && !profile.editing) go(`${page.base}/${page.id}/drive-plan`);
  } else {
    current.percent = 100;
    current.status = 'Import complete.';
    if (current.isUpload) void finishUpload(current, message.drive);
  }
  drawRun();
});

function importAssignments() {
  const started = startRun(profile.student, { type: 'QRTA_ASSIGNMENT_IMPORT_START' });
  if (started) { store.plan = null; store.studentId = null; }
}
function cancelRun() {
  if (!run?.requestId || run.cancelling) return;
  run.cancelling = true;
  run.status = 'Stop requested. Finishing the current upload...';
  window.postMessage({ source: APP_SOURCE, type: 'QRTA_ASSIGNMENT_IMPORT_CANCEL', requestId: run.requestId }, window.location.origin);
  drawRun();
}

/** After the upload: saves the shared folder's link, then adds the assessment form with its links. */
async function finishUpload(current, share) {
  const links = splitLinks(share?.links ?? {});
  if (!links) {
    current.status = 'The files were uploaded, but the view-only links were not created. The old folder link was kept, and the assessment document was not added.';
    current.error = share?.error || 'The browser extension did not send the links. Reload the extension, the OneDrive tab and this page, then upload again.';
    drawRun();
    return;
  }
  current.active = true;
  current.sharedUrl = links.standards;
  current.status = 'Saving the folder link...';
  drawRun();
  const problems = [];
  try {
    const updated = await api('PUT', `/students/${current.student.id}/files-folder`, { filesFolderUrl: links.standards });
    current.student = updated;
    current.sharedSaved = true;
    if (page.name === 'student' && page.id === updated.id && profile.student) {
      profile.student = updated;
      if (profile.editing) document.getElementById('en-filesFolderUrl').value = links.standards;
      else drawStudent();
    }
  } catch (error) {
    problems.push(`${t('The folder link was not saved for the student. The old link was kept.')} ${t(error.message)}`);
  }
  current.status = 'Adding the assessment document to Drive...';
  drawRun();
  try {
    await addAssessment(current, links.main, links.evidence);
    current.status = 'Import complete.';
    await markAssessmentDone(current, problems);
  } catch (error) {
    current.status = 'The files were uploaded, but the assessment document was not.';
    problems.push(t(error.message || 'Assessment document upload failed.'));
  }
  current.error = problems.join(' ').trim();
  current.active = false;
  if (!problems.length) void playChime();
  drawRun();
}

/** The files and the document are in Drive, so the student now has this procedure. */
async function markAssessmentDone(current, problems) {
  try {
    const procedure = (await loadProcedures()).find((item) => item.code === ASSESSMENT);
    if (!procedure) return;
    const updated = await markDone(current.student.id, procedure.id);
    current.student = updated;
    if (page.name !== 'student' || page.id !== updated.id || !profile.student) return;
    profile.student = updated;
    const box = root.querySelector(`[data-procedure="${procedure.id}"]`);
    if (box) box.checked = true;
    else drawStudent();
  } catch (error) {
    problems.push(`${t('The procedure could not be marked as done.')} ${t(error.message)}`);
  }
}

/** Fills the assessment form with this student's data and links, and puts it in their folder. */
async function addAssessment(current, mainLink, evidence) {
  const year = '2026';
  const student = current.student;
  const blob = await generateAssessment({
    teacherName: student.name.trim(), year, doctor: (student.teacherName ?? '').trim(), teacherId: (student.academicId ?? '').trim(),
    date: new Date().toISOString(), mainLink: mainLink.trim(),
    links: Object.fromEntries(Object.entries(evidence).map(([code, url]) => [`{{Link_${code.replace(/\./g, '_')}}}`, url.trim()])),
  });
  const folder = cleanFolderName(student.name);
  await uploadDocument(await toBase64(blob), `${folder}- أداة التطور المهني ${year}.docx`, folder ? [folder] : [], current.fast);
}
async function generateAssessment(request) {
  const blob = await api('POST', '/documents/generate', request, { blob: true, fallback: 'Could not generate the document.' });
  if (!blob.size) throw new Error('أعاد الخادم ملف Word فارغاً.');
  if (blob.size > 15 * 1024 * 1024) throw new Error('The generated document is too large to upload through the browser extension.');
  return blob;
}
function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the generated Word document.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(blob);
  });
}
function uploadDocument(base64, fileName, path, fast) {
  const requestId = newId();
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      window.removeEventListener('message', onMessage);
      clearTimeout(handshake);
      clearTimeout(limit);
      if (error) reject(new Error(error)); else resolve();
    };
    const onMessage = (event) => {
      const message = event.data;
      if (event.source !== window || event.origin !== window.location.origin || message?.source !== BRIDGE_SOURCE || message.requestId !== requestId) return;
      if (message.type === 'accepted') clearTimeout(handshake);
      else if (message.type === 'complete') finish();
      else if (message.type === 'failed') finish(typeof message.error === 'string' ? message.error : 'Assessment document upload failed.');
    };
    window.addEventListener('message', onMessage);
    const handshake = setTimeout(() => finish('The QRTA browser extension is not available. Install it and reload the page.'), 2000);
    const limit = setTimeout(() => finish('Timed out while uploading the assessment document to OneDrive.'), 180000);
    window.postMessage({ source: APP_SOURCE, type: 'QRTA_ASSESSMENT_UPLOAD_START', requestId, fileName, base64, path, fast: fast && path.length > 0 }, window.location.origin);
  });
}

const WORD_ICON = '<svg viewBox="0 0 40 48"><path d="M9 1h20l10 10v33a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3z" fill="#fff" stroke="#2b7cd3" stroke-width="1.5"/><path d="M29 1v7a3 3 0 0 0 3 3h7z" fill="#9cc7f0"/><path d="M26 19h8M26 25h8M26 31h8M13 39h21" stroke="#41a5ee" stroke-width="2" stroke-linecap="round"/><rect y="14" width="22" height="20" rx="2.5" fill="#185abd"/><path d="M5 19l3 10 3-9 3 9 3-10" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** The box is rebuilt only when its parts change, so the moving files do not restart every second. */
function drawRun(force = false) {
  const importButton = root.querySelector('[data-act=import]');
  if (importButton) importButton.disabled = !!run?.active;
  const box = document.getElementById('en-run');
  if (!box) return;
  if (!run || run.student.id !== page.id) { box.innerHTML = ''; return; }
  // Under 100 until everything is done: the link and the document come after the files.
  const percent = run.active ? Math.min(99, run.percent) : run.percent;
  const remaining = run.percent > 0 && run.percent < 100 && run.elapsed > 0 ? formatDuration(Math.ceil(run.elapsed * (100 - run.percent) / run.percent)) : '--:--';
  const hasPlan = !!store.plan && store.studentId === page.id && !run.active;
  const shape = JSON.stringify([run.startedAt, run.active, !!run.requestId, run.cancelling, run.sharedUrl, run.sharedSaved, run.copied, run.total > 0, run.error, hasPlan]);
  if (force || box.dataset.shape !== shape || !box.firstChild) {
    box.dataset.shape = shape;
    box.innerHTML = `<div class="card en-run"><div class="card-title"><span data-status></span>
        ${run.active && run.requestId ? `<button class="btn btn-r" data-act="cancel-run" ${run.cancelling ? 'disabled' : ''}>${T(run.cancelling ? 'Stopping...' : 'Stop import')}</button>` : ''}
        ${hasPlan ? `<a class="btn btn-g" href="${page.base}/${page.id}/drive-plan">${T('Review Drive structure')}</a>` : ''}</div>
      ${run.isUpload ? `<div class="en-scene" aria-hidden="true"><div class="en-logo"><img src="qrta-logo.png" alt="" width="211" height="44"></div>
          <div class="en-track">${run.active ? [0, 1, 2, 3, 4].map((n) => `<span class="en-file" style="--order:${n}">${WORD_ICON}</span>`).join('') : ''}</div>
          <div class="en-logo"><img src="onedrive-logo.svg" alt="" width="69" height="44"><span dir="ltr">OneDrive</span></div></div>
        <div class="en-bar"><div class="prog-tr" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-label="${T('Upload progress')}"><div class="prog-f" data-fill></div></div><strong dir="ltr" data-percent></strong></div>`
      : run.active ? '<div class="en-spin" aria-hidden="true"></div>' : ''}
      <div class="en-facts"><span>${T('Elapsed time')}: <bdi data-elapsed></bdi></span>
        ${run.active ? `<span>${T('Estimated remaining')}: <bdi data-remaining></bdi></span>` : ''}
        ${run.total > 0 ? `<span>${T('Progress count')}: <bdi data-progress></bdi></span>` : ''}</div>
      ${run.sharedUrl ? `<div class="en-shared"><strong>${T('Teacher standards folder link (view only)')}</strong>
        ${isHttp(run.sharedUrl) ? `<a href="${esc(run.sharedUrl)}" target="_blank" rel="noopener" dir="ltr">${esc(run.sharedUrl)}</a>` : `<bdi>${esc(run.sharedUrl)}</bdi>`}
        <button class="btn btn-gh" data-act="copy-shared">${T(run.copied ? 'Copied' : 'Copy')}</button>
        ${run.sharedSaved ? `<span>${T('Saved as the student files folder link.')}</span>` : ''}</div>` : ''}
      ${errorBox(run.error)}</div>`;
  }
  const set = (name, value) => { const item = box.querySelector(`[data-${name}]`); if (item && item.textContent !== value) item.textContent = value; };
  set('status', t(run.status));
  set('elapsed', formatDuration(run.elapsed));
  set('remaining', remaining);
  set('progress', `${run.completed} / ${run.total}`);
  set('percent', `${percent}%`);
  const fill = box.querySelector('[data-fill]');
  if (fill) { fill.style.width = `${percent}%`; fill.parentElement.setAttribute('aria-valuenow', percent); }
}

// The chime for a finished upload. Browsers block sound that no click led to, so it is prepared on the click.
let audio = null;
function prepareChime() {
  try {
    audio ??= new AudioContext();
    audio.resume().catch(() => undefined);
  } catch { /* No sound on this browser. */ }
}
async function playChime() {
  if (!audio) return;
  try {
    await audio.resume();
    // Three rising notes: C, E, G.
    [523.25, 659.25, 783.99].forEach((frequency, index) => {
      const start = audio.currentTime + 0.05 + index * 0.18;
      const end = start + (index === 2 ? 1.1 : 0.5);
      const note = audio.createOscillator();
      const volume = audio.createGain();
      note.type = 'triangle';
      note.frequency.value = frequency;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.35, start + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.001, end);
      note.connect(volume).connect(audio.destination);
      note.start(start);
      note.stop(end);
    });
  } catch { /* The upload is done either way. */ }
}

// ── Review page: which file goes in which standard ──────
let view;
function resetPlanView() {
  view = { onlyWithDocuments: false, editing: null, editMode: false, pane: 'files', selected: null, expanded: new Set() };
}
resetPlanView();
let drag = null;

function planRows(plan) {
  const picked = new Set(view.selected ? plan.targetsOf(view.selected) : []);
  const all = plan.rows();
  const rows = all.map((row, index) => {
    const [, code = '', rest = row.folder.name] = /^(\d(?:\.\d+)*)(?:\s+|$)(.*)$/.exec(row.folder.name) ?? [];
    const hasChildren = (all[index + 1]?.depth ?? 0) > row.depth;
    return {
      ...row, code, label: rest || plan.titles[code] || '', task: plan.tasks[code] ?? '', total: row.documents.length,
      hasChildren, targetable: row.depth >= 2 || !hasChildren, checked: picked.has(row.folder.id),
    };
  });
  // Rows list each folder before its subfolders, so counts add up from the end.
  const totals = new Map();
  for (const row of [...rows].reverse()) {
    row.total += totals.get(row.folder.id) ?? 0;
    const parent = row.folder.parentId;
    if (parent !== null) totals.set(parent, (totals.get(parent) ?? 0) + row.total);
  }
  const visible = [];
  let closedAt = null;
  for (const row of view.onlyWithDocuments ? rows.filter((item) => item.total > 0) : rows) {
    if (closedAt !== null && row.depth > closedAt) continue;
    closedAt = row.hasChildren && !view.expanded.has(row.folder.id) ? row.depth : null;
    visible.push(row);
  }
  return visible;
}

function openPlanPage() {
  const back = backLink(`${page.base}/${page.id}`, 'Back to student');
  if (!store.plan || store.studentId !== page.id) {
    root.innerHTML = `${back}<div class="card">${T('There is no structure to review. Go back and download the files again.')}</div>`;
    return;
  }
  const plan = store.plan;
  root.innerHTML = `${back}
    <div class="ph"><div><h1>${T('Drive structure')}</h1><p>${T('Pick a file, then tick the standards it supports. Everything is already filled in; change only what you need.')}</p></div>
      <div class="ph-actions"><button class="btn btn-g" data-act="upload-fast">${T('Upload to Drive')}</button><button class="btn btn-gh" data-act="upload-slow">${T('Slow upload (backup)')}</button></div></div>
    <div id="pl-unplaced" role="status"></div>
    ${plan.skipped.length ? `<details class="warn-box"><summary>${T('{count} items could not be downloaded', { count: plan.skipped.length })}</summary><ul>
      ${plan.skipped.map((item) => `<li><bdi>${esc(item.name || item.title || t('Unknown'))}</bdi>: ${T(item.reason)}</li>`).join('')}</ul></details>` : ''}
    <div class="tabs pl-tabs"><button data-act="pane" data-pane="files"></button><button data-act="pane" data-pane="folders">${T('Standards')}</button></div>
    <div class="pl-body"><aside class="card pl-pane" id="pl-files"></aside><div class="card pl-pane" id="pl-folders"></div></div>
    <svg class="pl-line" id="pl-line" aria-hidden="true" hidden><line/><circle r="5"/></svg><span id="pl-ghost" aria-hidden="true"></span>`;
  drawPlan();
}

function drawPlan() {
  const plan = store.plan;
  const filesBox = document.getElementById('pl-files');
  const foldersBox = document.getElementById('pl-folders');
  if (!plan || !filesBox) return;
  const focusKey = document.activeElement?.dataset?.key;
  const sources = plan.sources();
  const items = sources.map((source, index) => ({ source, index, count: plan.targetsOf(source).length }));
  // Files without a standard come first: they are the ones that need the user.
  const files = [...items.filter((item) => !item.count), ...items.filter((item) => item.count)];
  const unplaced = files.filter((item) => !item.count).length;
  document.getElementById('pl-unplaced').innerHTML = unplaced
    ? `<div class="en-error">${T('{count} files have no standard and will not be uploaded. Pick each one and tick its standard.', { count: unplaced })}</div>` : '';
  root.querySelectorAll('.pl-tabs button').forEach((button) => button.classList.toggle('active', button.dataset.pane === view.pane));
  root.querySelector('.pl-tabs [data-pane=files]').textContent = `${t('Files')} (${files.length})`;
  filesBox.classList.toggle('show', view.pane === 'files');
  foldersBox.classList.toggle('show', view.pane === 'folders');

  // While a file from this list is being dragged, its button must stay in the page.
  if (!drag) filesBox.innerHTML = `<div class="card-title">${T('Files')} <span class="b b-gr">${files.length}</span></div>${files.map(({ source, index, count }) => `
    <button type="button" class="pl-file ${view.selected === source ? 'selected' : ''}" aria-pressed="${view.selected === source}" draggable="true" data-act="pick" data-source="${index}" data-key="file-${index}">
      <strong dir="auto">${esc(source.name)}</strong><span dir="auto">${source.title ? esc(source.title) : T('Unknown')}</span><span dir="auto">${source.course ? esc(source.course) : T('Unknown')}</span>
      <span class="b ${count ? 'b-g' : 'b-r'}">${T(count ? '{count} standards' : 'No standard', { count })}</span></button>`).join('')}`;

  const small = (act, label, id = '', extra = '') => `<button type="button" class="btn btn-gh btn-sm" data-act="${act}" data-id="${id}" data-key="${act}-${id}" ${extra}>${T(label)}</button>`;
  foldersBox.innerHTML = `<div class="pl-toolbar"><b class="en-grow">${view.selected ? `${T('Selected file')}: <bdi>${esc(view.selected.name)}</bdi>` : T('Select a file first')}</b>
      <label class="ms-opt"><input type="checkbox" data-change="only" data-key="only" ${view.onlyWithDocuments ? 'checked' : ''}> ${T('Only folders with documents')}</label>
      ${small('open-all', 'Open all')}${small('close-all', 'Close all')}${small('edit-mode', view.editMode ? 'Done editing' : 'Edit folders')}${view.editMode ? small('add-folder', 'Add folder') : ''}</div>
    ${planRows(plan).map((row) => {
      const id = row.folder.id;
      const open = view.expanded.has(id);
      return `<div class="pl-row level-${Math.min(3, row.depth)} ${row.total ? '' : 'empty'} ${row.checked ? 'checked' : ''} ${drag?.over === id ? 'over' : ''}" style="margin-inline-start:${row.depth * 16}px" data-act="row" data-id="${id}">
        ${row.hasChildren ? `<button type="button" class="pl-chevron" data-act="toggle" data-id="${id}" data-key="toggle-${id}" aria-expanded="${open}" aria-label="${esc(row.code || row.label)}">${open ? '▾' : '◂'}</button>` : ''}
        ${view.selected && row.targetable ? `<input type="checkbox" data-change="target" data-id="${id}" data-key="target-${id}" ${row.checked ? 'checked' : ''} aria-label="${esc(row.code || row.label)}">` : ''}
        ${row.code ? `<bdi class="pl-code" dir="ltr">${esc(row.code)}</bdi>` : ''}
        ${view.editing === id ? `<input class="pl-title" dir="auto" value="${esc(row.folder.name)}" data-change="rename" data-id="${id}" data-key="rename-${id}" aria-label="${T('Folder name')}">`
          : `<span class="pl-title" dir="auto">${esc(row.label)}${row.task ? `<small>${T('Assignment')}: <bdi>${esc(row.task)}</bdi></small>` : ''}</span>`}
        <span class="b b-gr">${row.total}</span>
        ${view.editMode ? `${small('rename', 'Edit', id, `aria-label="${T('Edit {name}', { name: row.folder.name })}"`)}${small('add-folder', 'Add folder', id)}${small('remove-folder', 'Delete', id, `aria-label="${T('Remove {name}', { name: row.folder.name })}"`)}` : ''}
      </div>
      ${row.documents.length && !row.hasChildren ? `<div class="pl-chips" style="margin-inline-start:${(row.depth + 1) * 16}px">${row.documents.map((item) => `
        <span class="pl-chip ${view.selected === item.source ? 'selected' : ''}"><button type="button" draggable="true" dir="auto" data-act="pick" data-source="${sources.indexOf(item.source)}" data-document="${item.id}" data-key="doc-${item.id}">📄 ${esc(item.name)}</button>
        <button type="button" data-act="unfile" data-id="${item.id}" title="${T('Remove from this standard')}" aria-label="${T('Remove from this standard')}">✕</button></span>`).join('')}</div>` : ''}`;
    }).join('')}`;

  const renameBox = foldersBox.querySelector('[data-change=rename]');
  if (renameBox) { renameBox.focus(); renameBox.select(); }
  else if (focusKey) root.querySelector(`[data-key="${focusKey}"]`)?.focus({ preventScroll: true });
}

function pickFile(source) {
  view.selected = view.selected === source ? null : source;
  if (view.selected) {
    // Open the sections that already hold it, so its places are in view.
    for (const id of store.plan.targetsOf(source)) for (const parent of store.plan.ancestorsOf(id)) view.expanded.add(parent);
    view.pane = 'folders';
  }
}
function toggleTarget(id) {
  if (!view.selected) return;
  const current = store.plan.targetsOf(view.selected);
  store.plan.setTargets(view.selected, current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
}
function toggleOpen(id) { if (!view.expanded.delete(id)) view.expanded.add(id); }

async function uploadPlan(fast) {
  prepareChime();
  const mine = visit;
  const plan = store.plan;
  const id = page.id;
  root.querySelectorAll('[data-act^=upload]').forEach((button) => { button.disabled = true; });
  try {
    // Read again, so the document gets the student's latest details.
    const student = await loadStudent(id);
    if (mine !== visit) return;
    if (startRun(student, { type: 'QRTA_ASSIGNMENT_UPLOAD_START', upload: { ...plan.toUpload(student.name), fast } }, { isUpload: true, fast })) go(`${page.base}/${id}`);
  } catch (error) {
    if (mine === visit) toast.error(T('Upload to Drive'), T(error.message));
  }
  if (mine === visit) root.querySelectorAll('[data-act^=upload]').forEach((button) => { button.disabled = false; });
}

// ── Actions page ────────────────────────────────────────
async function openActionsPage() {
  const mine = visit;
  actionsRoot.innerHTML = `<div class="ph"><div><h1>إجراءات</h1><p>اختر إجراءً، ثم اختر الطالب.</p></div>
      <div class="ph-actions"><button class="btn btn-g" data-add-procedure>+ إضافة إجراء</button></div></div>
    <div id="ac-list"><p class="en-empty" role="status">جارٍ تحميل الإجراءات...</p></div>`;
  try {
    await loadProcedures();
    if (mine === visit) drawProcedures();
  } catch (error) {
    if (mine === visit) document.getElementById('ac-list').innerHTML = errorBox(error.message);
  }
}
function drawProcedures() {
  const box = document.getElementById('ac-list');
  if (!box) return;
  box.innerHTML = procedures.length
    ? `<div class="ac-cards">${procedures.map((item) => `<button class="card ac-card" data-pick-student="${item.id}" aria-haspopup="dialog"><b dir="auto">${esc(item.name)}</b><span class="b b-g">اختيار طالب</span></button>`).join('')}</div>`
    : '<p class="en-empty">لا توجد إجراءات. أضف أول إجراء.</p>';
}

function openAddProcedure() {
  const { overlay, close } = openDialog(`<form class="modal" role="dialog" aria-modal="true" aria-label="إضافة إجراء">
    <div class="mhdr"><h2>إضافة إجراء</h2><button type="button" class="mclose" data-close aria-label="${T('Close')}">✕</button></div>
    <div class="mbody"><div class="fr"><label for="ac-name">اسم الإجراء</label><input id="ac-name" name="name" required maxlength="200" dir="auto"></div></div>
    <div class="mftr"><button type="button" class="btn btn-gh" data-close>${T('Cancel')}</button><button class="btn btn-g" type="submit">إضافة</button></div></form>`);
  overlay.dataset.en = '1';
  overlay.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.target.querySelector('[type=submit]');
    if (overlay.dataset.busy) return;
    overlay.dataset.busy = '1';
    button.disabled = true;
    try {
      procedures.push(await api('POST', '/procedures', { name: event.target.elements.name.value }, { fallback: 'The procedure could not be added.' }));
      delete overlay.dataset.busy;
      close();
      drawProcedures();
      toast.success('تمت إضافة الإجراء', esc(event.target.elements.name.value));
    } catch (error) {
      toast.error('تعذّرت إضافة الإجراء', T(error.message));
    } finally {
      delete overlay.dataset.busy;
      button.disabled = false;
    }
  });
}

/** Shows the students who do not have this procedure yet; choosing one opens their page for it. */
async function openStudentPicker(procedureId) {
  const procedure = procedures.find((item) => item.id === procedureId);
  const { overlay, close } = openDialog(`<div class="modal" role="dialog" aria-modal="true" aria-label="${T('Choose a student')}">
    <div class="mhdr"><h2><bdi>${esc(procedure.name)}</bdi>: ${T('Choose a student')}</h2><button type="button" class="mclose" data-close aria-label="${T('Close')}">✕</button></div>
    <div class="ac-search tb"><input type="text" placeholder="${T('Search by name, username, or academic ID')}" aria-label="${T('Search by name, username, or academic ID')}"></div>
    <div class="mbody ac-people"><p class="en-empty" role="status">${T('Loading students...')}</p></div></div>`);
  overlay.dataset.en = '1';
  const search = overlay.querySelector('input');
  const people = overlay.querySelector('.ac-people');
  let students = null;
  let total = 0;
  const draw = () => {
    if (!students) return;
    const found = searchStudents(students, search.value);
    people.innerHTML = found.map((item) => `<button type="button" class="ac-person" data-student="${item.id}"><span class="en-av" aria-hidden="true">${initial(item.name)}</span>
      <span class="en-grow"><b dir="auto">${esc(item.name)}</b><small><bdi>${esc(item.username)}</bdi>${item.academicId ? ` · <bdi>${esc(item.academicId)}</bdi>` : ''}</small></span></button>`).join('')
      || `<p class="en-empty">${T(students.length ? 'No students match your search.' : total ? 'Every student already has this procedure.' : 'No students have been added.')}</p>`;
  };
  search.addEventListener('input', draw);
  people.addEventListener('click', (event) => {
    const person = event.target.closest('[data-student]');
    if (!person) return;
    close();
    go(`#/actions/${procedureId}/students/${person.dataset.student}${isPortfolio(procedure) ? '/portfolio' : hasStudentWork(procedure) ? '/work' : ''}`);
  });
  try {
    const all = await api('GET', '/students', undefined, { fallback: 'Students could not be loaded.' });
    total = all.length;
    students = hasStudentWork(procedure) ? all : all.filter((item) => !item.procedureIds.includes(procedureId));
    draw();
  } catch (error) {
    people.innerHTML = errorBox(error.message);
  }
}
actionsRoot.addEventListener('click', (event) => {
  const card = event.target.closest('[data-pick-student]');
  if (card) void openStudentPicker(Number(card.dataset.pickStudent));
  else if (event.target.closest('[data-add-procedure]')) openAddProcedure();
});

// ── Signing in ──────────────────────────────────────────
let signedIn = false;
let session = { username: '', isBase: false, pages: [] };
const signInBox = document.getElementById('lq-login');
const boxTop = () => `<img src="${document.querySelector('.lbrand img').src}" alt="شعار لُقى">`;

async function checkSession() {
  signInBox.innerHTML = `<div class="card lq-box">${boxTop()}<p role="status">جارٍ فتح المنصة...</p></div>`;
  let answer = null;
  try {
    const response = await fetch('/api/auth/state');
    if (response.ok) answer = await response.json();
  } catch { /* Tried again below. */ }
  // Right after Docker starts, the server needs a few seconds.
  if (!answer?.state) { setTimeout(checkSession, 2000); return; }
  if (answer.state === 'signed-in') enter(answer);
  else showSignIn(answer.state);
}

function enter(answer) {
  // Another admin signed in on the same page: start clean, so nothing of the last one stays.
  if (session.username && session.username !== answer.username) { location.reload(); return; }
  signedIn = true;
  applyAccess(answer);
  signInBox.hidden = true;
  signInBox.innerHTML = '';
  document.querySelector('.stage').inert = false;
  document.getElementById('lq-user').hidden = false;
  route();
}

// ── Permissions: one for each page ──────────────────────
// The server checks them too; hiding a page here is only for a clear menu.
const TAB_OF_PAGE = { students: 'pg-management', procedures: 'pg-reports' };
const PAGES = ['students', 'procedures', 'dashboard', 'm365', 'delegation', 'workflow', 'automation', 'admin', 'backup', 'support'];
const tabOf = (name) => document.querySelector(`.lstab[data-sub="${TAB_OF_PAGE[name] ?? `pg-${name}`}"]`);
const can = (name) => session.pages.includes(name);

function applyAccess(answer) {
  session = { username: answer.username, isBase: answer.isBase, pages: answer.pages };
  document.getElementById('lq-name').textContent = session.username;
  for (const name of PAGES) tabOf(name).classList.toggle('vis', can(name));
  document.querySelector('[data-sub=pg-admins]').classList.toggle('vis', session.isBase);
}
async function refreshAccess() {
  try {
    const answer = await (await fetch('/api/auth/state')).json();
    if (signedIn && answer.state === 'signed-in') applyAccess(answer);
  } catch { /* The next action asks again. */ }
}
/** For an admin who may not open the page in the address. */
function openFirstPage() {
  const first = PAGES.find(can);
  if (first) { tabOf(first).click(); return; }
  document.querySelectorAll('.pg').forEach((item) => item.classList.remove('show'));
  toast.warning('لا توجد صفحات متاحة لك', 'اطلب من الادمن الأساسي إعطاءك صلاحية.');
}

// ── Admins page, for the base admin only ────────────────
let admins = [];
async function openAdminsPage() {
  visit++;
  const mine = visit;
  page = { name: 'admins', id: null, procedureId: null, base: '#/students', back: '#/students' };
  document.querySelectorAll('.ov[data-en]').forEach((item) => item.remove());
  showPage('pg-admins');
  setSubActive('pg-admins');
  adminsRoot.innerHTML = `<div class="ph"><div><h1>الأدمن</h1><p>أضف ادمن واختر الصفحات التي يمكنه فتحها.</p></div>
      <div class="ph-actions"><button class="btn btn-g" data-admin="add">+ إضافة ادمن</button></div></div>
    <div id="ad-list"><p class="en-empty" role="status">جارٍ التحميل...</p></div>`;
  try {
    admins = await api('GET', '/admins', undefined, { fallback: 'The admins could not be loaded.' });
    if (mine === visit) drawAdmins();
  } catch (error) {
    if (mine === visit) document.getElementById('ad-list').innerHTML = errorBox(error.message);
  }
}
function drawAdmins() {
  const box = document.getElementById('ad-list');
  if (!box) return;
  box.innerHTML = `<div class="tbl-wrap"><div class="en-scroll"><table class="tbl"><thead><tr><th>${T('Username')}</th><th>الصفحات</th><th>${T('Actions')}</th></tr></thead><tbody>
    ${admins.map((item) => `<tr><td><b dir="auto">${esc(item.username)}</b></td>
      <td>${item.isBase ? '<span class="b b-g">الادمن الأساسي: كل الصفحات</span>' : item.pages.map((name) => `<span class="b b-gr">${esc(tabOf(name)?.textContent ?? name)}</span>`).join(' ') || 'لا يوجد'}</td>
      <td><div class="row-acts"><button data-admin="edit" data-id="${item.id}" aria-label="${T('Edit {name}', { name: item.username })}">${T('Edit')}</button>
        ${item.isBase ? '' : `<button class="en-del" data-admin="delete" data-id="${item.id}" aria-label="${T('Delete {name}', { name: item.username })}">${T('Delete')}</button>`}</div></td></tr>`).join('')}
    </tbody></table></div></div>`;
}

function openAdminForm(admin) {
  const title = admin ? 'تعديل الادمن' : 'إضافة ادمن';
  const { overlay, close } = openDialog(`<form class="modal" role="dialog" aria-modal="true" aria-label="${title}">
    <div class="mhdr"><h2>${title}</h2><button type="button" class="mclose" data-close aria-label="${T('Close')}">✕</button></div>
    <div class="mbody">
      ${field('Username', 'username', { value: admin?.username, required: true, attrs: 'dir="auto" maxlength="100" autocomplete="off"' })}
      ${field(admin ? 'New password' : 'Password', 'password', { type: 'password', required: !admin, attrs: 'dir="ltr" minlength="8" maxlength="256" autocomplete="new-password"', note: `<small>${admin ? 'اترك الحقل فارغاً للإبقاء على كلمة المرور الحالية.' : '8 أحرف على الأقل.'}</small>` })}
      ${admin?.isBase ? '<p class="en-hint">الادمن الأساسي يفتح كل الصفحات دائماً، ولا يمكن حذفه.</p>' : `<fieldset class="en-checks"><legend>الصفحات المسموحة</legend>${PAGES.map((name) => `
        <label class="ms-opt"><input type="checkbox" name="pages" value="${name}" ${admin?.pages.includes(name) ? 'checked' : ''}> ${esc(tabOf(name).textContent)}</label>`).join('')}</fieldset>`}</div>
    <div class="mftr"><button type="button" class="btn btn-gh" data-close>${T('Cancel')}</button><button class="btn btn-g" type="submit">${admin ? T('Save changes') : 'إضافة'}</button></div></form>`);
  overlay.dataset.en = '1';
  overlay.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (overlay.dataset.busy) return;
    const data = new FormData(event.target);
    const button = event.target.querySelector('[type=submit]');
    overlay.dataset.busy = '1';
    button.disabled = true;
    try {
      const saved = await api(admin ? 'PUT' : 'POST', admin ? `/admins/${admin.id}` : '/admins',
        { username: data.get('username'), password: data.get('password') || null, pages: data.getAll('pages') }, { fallback: 'The admin could not be saved.' });
      admins = admin ? admins.map((item) => (item.id === saved.id ? saved : item)) : [...admins, saved];
      if (saved.isBase) applyAccess(saved);
      delete overlay.dataset.busy;
      close();
      drawAdmins();
      toast.success('تم حفظ الادمن', esc(saved.username));
    } catch (error) {
      toast.error('تعذّر حفظ الأدمن', T(error.message));
    } finally {
      delete overlay.dataset.busy;
      button.disabled = false;
    }
  });
}

function openAdminDelete(admin) {
  const { overlay, close } = openDialog(`<div class="cdlg" role="dialog" aria-modal="true" aria-label="حذف الادمن">
    <div class="ch"><h3>حذف الادمن</h3><p>هل تريد حذف <bdi>${esc(admin.username)}</bdi>؟ لن يستطيع الدخول بعد ذلك.</p></div>
    <div class="cf"><button class="btn btn-gh" data-close>${T('Cancel')}</button><button class="btn btn-r" data-ok>${T('Delete')}</button></div></div>`);
  overlay.dataset.en = '1';
  const button = overlay.querySelector('[data-ok]');
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await api('DELETE', `/admins/${admin.id}`, undefined, { fallback: 'The admin could not be deleted.' });
      admins = admins.filter((item) => item.id !== admin.id);
      close();
      drawAdmins();
      toast.success('تم حذف الأدمن', esc(admin.username));
    } catch (error) {
      toast.error('تعذّر حذف الأدمن', T(error.message));
      button.disabled = false;
    }
  });
}
adminsRoot.addEventListener('click', (event) => {
  const button = event.target.closest('[data-admin]');
  if (!button) return;
  const admin = admins.find((item) => item.id === Number(button.dataset.id));
  if (button.dataset.admin === 'delete') openAdminDelete(admin);
  else openAdminForm(admin);
});

function showSignIn(state, notice = '') {
  if (!signInBox.hidden && document.getElementById('lq-form')) return;
  const first = state === 'first-admin';
  signedIn = false;
  document.querySelectorAll('.ov[data-en]').forEach((item) => item.remove());
  document.querySelector('.stage').inert = true;
  document.getElementById('lq-user').hidden = true;
  signInBox.hidden = false;
  signInBox.innerHTML = `<form class="card lq-box" id="lq-form">${boxTop()}<h1>${first ? 'إنشاء الادمن الأول' : 'تسجيل الدخول'}</h1>
    <p>${first ? 'اختر اسم مستخدم وكلمة مرور للدخول إلى لُقى. احفظ كلمة المرور في مكان آمن.' : 'أدخل اسم المستخدم وكلمة المرور.'}</p>
    <div id="lq-error">${errorBox(notice)}</div>
    <div class="fr"><label for="lq-username">${T('Username')}</label><input id="lq-username" required maxlength="100" dir="auto" autocomplete="username"></div>
    <div class="fr"><label for="lq-password">${T('Password')}</label><input id="lq-password" type="password" required ${first ? 'minlength="8"' : ''} maxlength="256" dir="ltr" autocomplete="${first ? 'new-password' : 'current-password'}">${first ? '<small>8 أحرف على الأقل.</small>' : ''}</div>
    ${first ? `<div class="fr"><label for="lq-again">أعد كتابة كلمة المرور</label><input id="lq-again" type="password" required dir="ltr" autocomplete="new-password"></div>` : ''}
    <button class="btn btn-g" type="submit">${first ? 'إنشاء ودخول' : 'دخول'}</button></form>`;
  const form = document.getElementById('lq-form');
  document.getElementById('lq-username').focus();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('.btn');
    const problem = document.getElementById('lq-error');
    const username = document.getElementById('lq-username').value;
    const password = document.getElementById('lq-password').value;
    if (first && password !== document.getElementById('lq-again').value) {
      problem.innerHTML = errorBox('كلمتا المرور غير متطابقتين.');
      return;
    }
    button.disabled = true;
    problem.innerHTML = '';
    try {
      enter(await api('POST', first ? '/auth/first-admin' : '/auth/login', { username, password }, { fallback: 'The server did not answer. Try again.' }));
    } catch (error) {
      problem.innerHTML = errorBox(error.message);
      button.disabled = false;
    }
  });
}

function openPreferences() {
  const { overlay } = openDialog(`<div class="modal lq-preferences" role="dialog" aria-modal="true" aria-label="الإعدادات">
    <div class="mhdr"><h2>الإعدادات</h2><button type="button" class="mclose" data-close aria-label="إغلاق">✕</button></div>
    <div class="mbody">
      <div class="fr"><label for="lq-theme">مظهر الشاشة</label>
        <select id="lq-theme"><option value="light">فاتح</option><option value="dark">داكن</option></select>
      </div>
      ${session.isBase ? `<form id="lq-drive-settings">
        <div class="fr"><label for="lq-drive-key">مفتاح Google Drive API</label>
          <input id="lq-drive-key" type="password" dir="ltr" required maxlength="256" autocomplete="off">
          <small>يُستخدم المفتاح تلقائيًا في مهام الإنجاز لكل الطلاب.</small>
        </div>
        <button class="btn btn-g" type="submit">حفظ المفتاح</button>
      </form>` : ''}
    </div>
  </div>`);
  overlay.dataset.en = '1';
  const theme = overlay.querySelector('#lq-theme');
  theme.value = document.documentElement.dataset.theme || 'light';
  theme.addEventListener('change', () => {
    document.documentElement.dataset.theme = theme.value;
    try { localStorage.setItem('luqa-theme', theme.value); } catch { /* Apply the theme for this session. */ }
  });
  theme.focus();

  const form = overlay.querySelector('#lq-drive-settings');
  if (!form) return;
  const input = form.querySelector('#lq-drive-key');
  const button = form.querySelector('button');
  const showStatus = configured => {
    input.placeholder = configured ? 'تم حفظ مفتاح. أدخل مفتاحًا جديدًا لاستبداله.' : '';
  };
  api('GET', '/settings/google-drive')
    .then(({ configured }) => showStatus(configured))
    .catch(error => toast.error('تعذّر تحميل إعدادات Google Drive', T(error.message)));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      await api('PUT', '/settings/google-drive', { apiKey: input.value.trim() });
      input.value = '';
      showStatus(true);
      toast.success('تم حفظ مفتاح Google Drive', 'سيُستخدم في كل مهام الإنجاز.');
    } catch (error) {
      toast.error('تعذّر حفظ مفتاح Google Drive', T(error.message));
    } finally {
      button.disabled = false;
    }
  });
}

document.getElementById('lq-preferences').addEventListener('click', openPreferences);
document.getElementById('lq-out').addEventListener('click', async () => {
  try {
    await api('POST', '/auth/logout');
  } catch (error) {
    toast.error('تسجيل الخروج', T(error.message));
    return;
  }
  // A fresh page, so no student information stays behind the sign-in box.
  location.href = '/';
});

// ── Dragging: a chip moves its file, a file from the list is added ──
root.addEventListener('dragstart', (event) => {
  const button = event.target.closest?.('[draggable=true][data-source]');
  if (!button) return;
  const source = store.plan.sources()[Number(button.dataset.source)];
  const move = button.dataset.document !== undefined;
  event.dataTransfer.setData('text/plain', source.name);
  event.dataTransfer.effectAllowed = move ? 'move' : 'copy';
  if (!move) event.dataTransfer.setDragImage(document.getElementById('pl-ghost'), 0, 0);
  // Changing the page during dragstart itself can cancel the drag.
  setTimeout(() => { drag = { source, documentId: move ? Number(button.dataset.document) : null, handle: move ? null : button, over: null, timer: null }; });
});
root.addEventListener('dragover', (event) => {
  const row = drag && event.target.closest?.('.pl-row');
  if (!row) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = drag.documentId !== null ? 'move' : 'copy';
  const id = Number(row.dataset.id);
  if (drag.over === id) return;
  drag.over = id;
  root.querySelectorAll('.pl-row.over').forEach((item) => item.classList.remove('over'));
  row.classList.add('over');
  // A closed section opens when a dragged file rests on it, so its standards can be reached.
  clearTimeout(drag.timer);
  if (!view.expanded.has(id) && store.plan.folders.some((item) => item.parentId === id)) {
    drag.timer = setTimeout(() => { view.expanded.add(id); drawPlan(); }, 500);
  }
});
root.addEventListener('drop', (event) => {
  const row = drag && event.target.closest?.('.pl-row');
  if (!row) return;
  event.preventDefault();
  const id = Number(row.dataset.id);
  const { source, documentId } = drag;
  if (documentId !== null) store.plan.dropDocument(documentId, id, true);
  else store.plan.setTargets(source, [...new Set([...store.plan.targetsOf(source), id])]);
  endDrag();
});
window.addEventListener('dragover', (event) => {
  const line = document.getElementById('pl-line');
  if (!drag?.handle || !line) return;
  const box = drag.handle.getBoundingClientRect();
  const [x1, y1, x2, y2] = [box.left + box.width / 2, box.top + box.height / 2, event.clientX, event.clientY];
  for (const [name, value] of Object.entries({ x1, y1, x2, y2 })) line.firstElementChild.setAttribute(name, value);
  line.lastElementChild.setAttribute('cx', x2);
  line.lastElementChild.setAttribute('cy', y2);
  line.removeAttribute('hidden');
});
function endDrag() {
  if (!drag) return;
  clearTimeout(drag.timer);
  drag = null;
  document.getElementById('pl-line')?.setAttribute('hidden', '');
  drawPlan();
}
window.addEventListener('dragend', endDrag);
// The browser sends no dragend if the dragged item was redrawn meanwhile; the pointer moves again only after a drag.
window.addEventListener('mousemove', endDrag);

// ── Clicks and changes ──────────────────────────────────
const byId = (id) => list.students.find((item) => item.id === Number(id));
async function copyStudent(student) {
  if (await copyText(formatStudentText(student))) toast.success(T('Information copied'), esc(student.name));
  else toast.error(T('The information could not be copied.'), esc(student.name));
}

const actions = {
  add: openAddDialog,
  delete: ({ id }) => openDeleteDialog(byId(id)),
  page: ({ page: number }) => { list.first = Number(number) * list.rows; saveListState(); drawList(); },
  copy: ({ id }) => copyStudent(byId(id)),
  'copy-profile': () => copyStudent(profile.student),
  'list-pdf': async ({ id }) => {
    if (list.pdfId !== null) return;
    list.pdfId = Number(id);
    drawList();
    try { await downloadStudentPdf(byId(id)); } catch (error) { toast.error(T('Download PDF'), T(error.message)); }
    list.pdfId = null;
    drawList();
  },
  edit: () => { Object.assign(profile, { editing: true }); drawStudent(); },
  'cancel-edit': () => { profile.editing = false; drawStudent(); },
  pdf: pdfFromProfile,
  done: finishProcedure,
  import: importAssignments,
  'cancel-run': cancelRun,
  'copy-shared': async () => { run.copied = await copyText(run.sharedUrl); drawRun(); },
  'upload-fast': () => uploadPlan(true),
  'upload-slow': () => uploadPlan(false),
  pane: ({ pane }) => { view.pane = pane; drawPlan(); },
  pick: ({ source }) => { pickFile(store.plan.sources()[Number(source)]); drawPlan(); },
  unfile: ({ id }) => { store.plan.removeDocument(Number(id)); drawPlan(); },
  toggle: ({ id }) => { toggleOpen(Number(id)); drawPlan(); },
  row: ({ id }) => {
    const row = planRows(store.plan).find((item) => item.folder.id === Number(id));
    if (row?.hasChildren) toggleOpen(Number(id));
    else if (row?.targetable) toggleTarget(Number(id));
    drawPlan();
  },
  'open-all': () => { store.plan.folders.forEach((item) => view.expanded.add(item.id)); drawPlan(); },
  'close-all': () => { view.expanded.clear(); drawPlan(); },
  'edit-mode': () => { view.editMode = !view.editMode; view.editing = null; drawPlan(); },
  rename: ({ id }) => { view.editing = Number(id); drawPlan(); },
  'add-folder': ({ id }) => {
    const parent = id ? Number(id) : null;
    if (parent !== null) view.expanded.add(parent);
    view.onlyWithDocuments = false;
    view.editing = store.plan.addFolder(parent, t('New folder')).id;
    drawPlan();
  },
  'remove-folder': ({ id }) => { store.plan.removeFolder(Number(id)); drawPlan(); },
};
root.addEventListener('click', (event) => {
  if (event.target.closest('input')) return;
  const item = event.target.closest('[data-act]');
  if (item && !item.disabled) void actions[item.dataset.act]?.(item.dataset);
});
root.addEventListener('input', (event) => {
  if (event.target.id === 'en-search') { list.searchTerm = event.target.value; list.first = 0; saveListState(); drawList(); }
  if (event.target.id === 'en-balance') drawBalanceSum();
});
root.addEventListener('change', (event) => {
  const box = event.target;
  if (box.id === 'en-rows') { list.rows = Number(box.value); keepPageInRange(); drawList(); }
  if (box.dataset.change === 'only') { view.onlyWithDocuments = box.checked; drawPlan(); }
  if (box.dataset.change === 'target') { toggleTarget(Number(box.dataset.id)); drawPlan(); }
  if (box.dataset.change === 'rename' && view.editing === Number(box.dataset.id)) { store.plan.rename(Number(box.dataset.id), box.value); view.editing = null; drawPlan(); }
});
root.addEventListener('keydown', (event) => {
  if (event.target.dataset?.change !== 'rename' || !['Enter', 'Escape'].includes(event.key)) return;
  // Without this, Enter would also press the button that gets the focus next.
  event.preventDefault();
  view.editing = null;
  if (event.key === 'Enter') store.plan.rename(Number(event.target.dataset.id), event.target.value);
  drawPlan();
});
// Collected files live only in this page.
window.addEventListener('beforeunload', (event) => { if (run?.active || run?.planReady) event.preventDefault(); });

// document.getElementById('en-home').addEventListener('click', (event) => { event.preventDefault(); go('#/students'); });
document.querySelector('[data-sub=pg-management]').addEventListener('click', () => go('#/students'));
document.querySelector('[data-sub=pg-reports]').addEventListener('click', () => go('#/actions'));
document.querySelector('[data-sub=pg-admins]').addEventListener('click', () => go('#/admins'));
window.addEventListener('hashchange', route);
void checkSession();
window.saveBlob = saveBlob;
