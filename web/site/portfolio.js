export const standardGroups = {
  "أدلة المعرفة المهنية": [
    "من مقالاتي في رحلة الدبلوم",
    "تحليل محتوى دروس",
    "نماذج من مهمات المساق الأول الرئيسية",
    "نماذج من دراسة الحالة من المساق الأول",
    "تحليل ممارسات صفية بناء على فهم المساق الأول"
  ],
  "أدلة الممارسة المهنية": [
    "خطط دروس توضح دمج المعرفة التربوية بالمبحث تعكس فهما واضحا للدمج والتمايز في بيئة التعلم",
    "أنشطة صفية مبتكرة",
    "نماذج من مهمات المساق الثاني الرئيسية",
    "البحث الاستقصائي",
    "العرض التقديمي لتقرير البحث الاستقصائي (البوستر)",
    "أدوات تقويم تم إعدادها أو اختبارات وجدول المواصفات",
    "استخدام أدوات رقمية في التدريس",
    "أعمال لا منهجية",
    "نموذج الملاحظة الرسمية (عدد 2)"
  ],
  "أدلة الأخلاقيات المهنية": [
    "شهادات حضور لدورات تدريبية",
    "تقييمات من مشرفين أو من الصديق الناقد أو مدير المدرسة",
    "خطة تطوير مهني مستقبلية",
    "مقطع الفيديو الذي تم تصويره في اللقاء التأملي"
  ],
  "البيان الختامي": [
    "البيان الختامي"
  ]
};
const SUPABASE_URL = "https://dnyimvltvugvrzaifigh.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_XPKjceIoLDxK7TlMkibbHw_0qDzCUxY";

const fields = {
  studentName: 'اسم الباحث',
  courseName: 'اسم المساق',
  adminName: 'اسم المشرف',
  portfolioTitle: 'عنوان ملف الإنجاز',
  academicYear: 'العام الدراسي',
  ministryNumber: 'الرقم الأكاديمي',
  courses: 'الدورات',
  experiences: 'الخبرات',
  qualifications: 'المؤهلات'
};
const portfolioExamples = {
  courses: 'إدارة الصف، التقويم التربوي',
  experiences: 'تدريس الرياضيات لمدة سنتين، تنسيق الأنشطة المدرسية',
  qualifications: 'بكالوريوس رياضيات، دبلوم تأهيل تربوي'
};
export const portfolioFieldHints = Object.fromEntries(Object.entries(portfolioExamples).map(
  ([name, example]) => [name, `افصل بين العناصر بفاصلة  (،). مثال: ${example}`]
));

function driveFolderId(value) {
  return value.match(/^[\w-]+$/)?.[0] ??
    value.match(/^https:\/\/drive\.google\.com\/.*?(?:\/folders\/|[?&]id=)([\w-]+)/)?.[1];
}

export async function listPortfolioDriveFiles(folder) {
  const folderId = driveFolderId(folder);
  if (!folderId) throw new Error('جلب الأدلة يتطلب رابط مجلد Google Drive أو معرّفه.');
  const queue = [{ id: folderId, path: '' }];
  const seen = new Set();
  const collected = new Map();
  for (const { id, path } of queue) {
    if (seen.has(id)) continue;
    seen.add(id);
    let pageToken;
    do {
      const params = new URLSearchParams({ folderId: id });
      if (pageToken) params.set('pageToken', pageToken);
      const response = await fetch(`/api/portfolio/drive-files?${params}`);
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.message || error?.detail || 'تعذّر جلب ملفات Google Drive.');
      }
      const page = await response.json();
      for (const file of page.files ?? []) {
        const label = [path, file.name].filter(Boolean).join(' / ');
        if (file.mimeType === 'application/vnd.google-apps.folder') queue.push({ id: file.id, path: label });
        else collected.set(file.id, { ...file, label });
      }
      pageToken = page.nextPageToken;
    } while (pageToken);
  }
  return [...collected.values()];
}

export function mountPortfolio(root, student) {
  const standards = Object.entries(standardGroups).flatMap(([main, titles]) =>
    titles.map(title => ({ main, title, files: new Map(), reflection: '' })));
  let files = [];
  let pending;
  let busy = false;

  root.innerHTML = `
  <form>
    <div class="ph">
      <div><h1>إنشاء مهمة الإنجاز</h1><p class="pf-student"></p></div>
      <button class="btn btn-g" type="submit">نشر ملف الإنجاز</button>
    </div>
    <div class="pf-status" role="status" aria-live="polite" hidden></div>
    <fieldset class="card">
      <legend>بيانات الباحث</legend>
      <div class="pf-fields pf-profile">
        ${Object.entries(fields).filter(([name]) => !Object.hasOwn(portfolioExamples, name)).map(([name, label]) => `
          <label class="fr"><span>${label}</span>
            <input name="${name}" ${name === 'studentName' ? 'readonly' : ''} dir="auto">
          </label>`).join('')}
      </div>
      <div class="pf-background">
        <p>افصل بين العناصر بفاصلة  <b>،</b></p>
        <div class="pf-fields pf-profile">
          ${Object.entries(portfolioExamples).map(([name, example]) => `
            <label class="fr"><span>${fields[name]}</span>
              <textarea name="${name}" rows="2" dir="auto" aria-describedby="pf-hint-${name}"></textarea>
              <small id="pf-hint-${name}">مثال: ${example}</small>
            </label>`).join('')}
        </div>
      </div>
    </fieldset>
    <fieldset class="card">
      <legend>ملفات Google Drive</legend>
      <div class="pf-fields pf-drive">
        <label class="fr"><span>رابط ملف درايف</span><input name="folder" dir="ltr"></label>
        <button class="btn btn-n" type="button" data-action="fetch">جلب الملفات</button>
      </div>
    </fieldset>
    <div class="pf-evidence">
      <fieldset class="card">
        <legend>المعايير والتأملات</legend>
        <label class="fr"><span>المعيار</span><select name="standard"></select></label>
        <div class="pf-buttons">
          <button class="btn btn-gh" type="button" data-action="add">إضافة معيار</button>
          <button class="btn btn-gh" type="button" data-action="edit">تعديل المعيار</button>
          <button class="btn btn-gh" type="button" data-action="remove">حذف المعيار</button>
        </div>
        <label class="fr"><span>التأمل الذاتي</span><textarea name="reflection"></textarea></label>
      </fieldset>
      <fieldset class="card">
        <legend>الأدلة المسندة إلى المعيار</legend>
        <label class="fr"><span>البحث في الملفات</span><input name="search" type="search"></label>
        <div class="pf-buttons">
          <button class="btn btn-gh" type="button" data-action="all">تحديد نتائج البحث</button>
          <button class="btn btn-gh" type="button" data-action="clear">مسح الإسناد</button>
          <span class="pf-count"></span>
        </div>
        <div class="pf-files"></div>
      </fieldset>
    </div>
  </form>`;

  const form = root.querySelector('form');
  const field = name => form.elements.namedItem(name);
  root.querySelector('.pf-student').textContent = [student.name, student.academicId].filter(Boolean).join(' · ');
  field('studentName').value = student.name;
  field('adminName').value = student.teacherName ?? '';
  field('ministryNumber').value = student.academicId ?? '';
  field('folder').value = student.googleDriveUrl ?? '';
  field('qualifications').value = student.qualifications ?? '';
  field('experiences').value = student.experiences ?? '';
  field('courses').value = student.courses ?? '';
  field('academicYear').value = String(new Date().getFullYear());
  const status = root.querySelector('.pf-status');
  const select = field('standard');
  const active = () => standards[Number(select.value)];
  const assigned = () => active().files;
  const fileList = root.querySelector('.pf-files');

  function showProgress(message) {
    status.hidden = false;
    status.textContent = message;
  }

  function renderStandards(selected = 0) {
    select.replaceChildren(...standards.map(({ main, title }, index) => new Option(`${main} — ${title}`, index)));
    select.value = selected;
    switchStandard();
  }

  function switchStandard() {
    field('reflection').value = active().reflection;
    renderFiles();
  }

  function visibleFiles() {
    const available = new Map(files.map(file => [file.id, file]));
    for (const [id, file] of assigned()) available.set(id, file);
    const search = field('search').value.trim().toLowerCase();
    return [...available.values()].filter(file => file.label.toLowerCase().includes(search));
  }

  function showCount() {
    root.querySelector('.pf-count').textContent = `${assigned().size} ملفات مسندة`;
  }

  function renderFiles() {
    fileList.replaceChildren();
    for (const file of visibleFiles()) {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = assigned().has(file.id);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) assigned().set(file.id, file);
        else assigned().delete(file.id);
        showCount();
      });
      label.append(checkbox, document.createTextNode(file.label));
      fileList.append(label);
    }
    if (!fileList.childElementCount) fileList.textContent = 'لا توجد ملفات مطابقة.';
    showCount();
  }

  async function loadDrive() {
    files = await listPortfolioDriveFiles(field('folder').value.trim());
    renderFiles();
    status.hidden = true;
    toast.success('ملفات Google Drive', `تم جلب ${files.length} ملفًا.`);
  }

  async function insert(table, payload, returnRows = false) {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Prefer: returnRows ? 'return=representation' : 'return=minimal'
      },
      body: JSON.stringify(payload)
    });
    if (!response.ok) throw new Error(`تعذّر النشر إلى خدمة ملف الإنجاز (HTTP ${response.status}).`);
    if (returnRows) return response.json();
  }

  async function publish() {
    if (!pending) {
      const metadata = Object.fromEntries(Object.keys(fields).map(name => [name, field(name).value.trim()]));
      for (const name of ['courseName', 'academicYear', 'ministryNumber']) metadata[name] ||= 'غير محدد';
      metadata.studentName = student.name;
      metadata.portfolioTitle ||= 'ملف الإنجاز';
      const items = standards.flatMap(({ title, main, files, reflection }) => {
        const evidence = [...files.values()].map(file => ({
          fileName: file.name,
          fileUrl: file.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`
        }));
        if (!evidence.length && reflection.trim()) evidence.push({ fileName: 'نص التأمل الذاتي للمعيار', fileUrl: '#' });
        return evidence.map(file => ({ ...file, mainTrack: main, subTrack: title, reflection }));
      });
      if (!items.length) throw new Error('أسند ملفًا إلى معيار أو أضف تأملًا قبل النشر.');
      const [saved] = await insert('students', metadata, true);
      if (saved?.id == null) throw new Error('لم تُرجع خدمة النشر معرّف الباحث.');
      pending = { studentName: student.name, items: items.map(item => ({ ...item, student_id: saved.id })) };
    }
    await insert('portfolio_items', pending.items);
    const view = new URL('https://showportfoliofile.netlify.app/');
    view.searchParams.set('name', pending.studentName);
    pending = undefined;
    showProgress('تم نشر ملف الإنجاز. ');
    toast.success('تم نشر ملف الإنجاز', 'رابط العرض متاح في النموذج.');
    const link = document.createElement('a');
    link.href = view;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'فتح رابط العرض';
    status.append(link);
  }

  async function run(action, progress) {
    if (busy) return;
    busy = true;
    const controls = [...form.elements].filter(element => element.matches('input, textarea, select, button, fieldset'));
    controls.forEach(element => { element.disabled = true; });
    showProgress(progress);
    try {
      await action();
    } catch (error) {
      status.hidden = true;
      const message = document.createElement('span');
      message.textContent = pending ? `${error.message} اضغط «استكمال النشر» لإعادة إرسال الأدلة.` : error.message;
      toast.error('تعذّر إكمال العملية', message.innerHTML);
    } finally {
      busy = false;
      controls.forEach(element => { element.disabled = Boolean(pending) && element.type !== 'submit'; });
      root.querySelector('[type=submit]').textContent = pending ? 'استكمال النشر' : 'نشر ملف الإنجاز';
    }
  }

  select.addEventListener('change', switchStandard);
  field('reflection').addEventListener('input', event => { active().reflection = event.target.value; });
  field('search').addEventListener('input', renderFiles);

  form.addEventListener('click', event => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!action || busy || pending) return;
    if (action === 'fetch') return run(loadDrive, 'جارٍ جلب الملفات…');
    if (action === 'all' || action === 'clear') {
      if (action === 'clear') assigned().clear();
      else for (const file of visibleFiles()) assigned().set(file.id, file);
      return renderFiles();
    }
    if (action === 'remove') {
      if (standards.length === 1 || !confirm('حذف هذا المعيار وتأمله وإسناداته؟')) return;
      standards.splice(Number(select.value), 1);
      return renderStandards();
    }
    const editing = action === 'edit';
    const title = prompt('عنوان المعيار', editing ? active().title : '')?.trim();
    if (!title) return;
    const main = prompt('المجموعة الرئيسية', active().main)?.trim();
    if (!main) return;
    if (editing) {
      Object.assign(active(), { title, main });
      renderStandards(Number(select.value));
    } else {
      standards.push({ title, main, reflection: '', files: new Map() });
      renderStandards(standards.length - 1);
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    run(publish, 'جارٍ نشر ملف الإنجاز…');
  });

  renderStandards();
}
