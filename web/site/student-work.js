import { listPortfolioDriveFiles, standardGroups } from './portfolio.js';
import { articleTarget, countDraftWords, generateArticle } from './article-draft.js';

const auditChecks = ['اسم الطالب والرقم الأكاديمي مطابقان', 'رابط مجلد الأدلة متاح', 'الملفات المطلوبة موجودة', 'الملفات تفتح بشكل صحيح', 'الإصدارات المكررة مستبعدة'];
const reviewChecks = ['بيانات الطالب والعنوان صحيحة', 'المعايير المطلوبة مكتملة', 'التأملات مرتبطة بالأدلة', 'روابط الأدلة تفتح للمستلم', 'تمت مراجعة النسخة النهائية'];
const articleSections = [['introduction', 'المقدمة'], ['question', 'المشكلة وسؤال البحث'], ['method', 'المنهجية'], ['findings', 'النتائج والمناقشة'], ['conclusion', 'الخلاصة والتوصيات'], ['references', 'المراجع']];
const slideSections = [['introduction', 'خلفية الموضوع'], ['question', 'المشكلة والأهداف'], ['method', 'المنهجية'], ['findings', 'النتائج الرئيسية'], ['conclusion', 'الخلاصة والتوصيات'], ['references', 'المراجع']];

const schemas = {
  audit: { checks: auditChecks, fields: [['missing', 'الملفات الناقصة', 'textarea'], ['notes', 'ملاحظات التدقيق', 'textarea']], drive: true },
  organize: { fields: [['notes', 'ملاحظات التصنيف', 'textarea']], drive: true },
  review: { checks: reviewChecks, fields: [['url', 'رابط ملف الإنجاز', 'url'], ['notes', 'التعديلات المطلوبة', 'textarea']] },
  article: { export: 'Word', sections: articleSections },
  presentation: { export: 'PowerPoint', sections: slideSections },
  delivery: { fields: [['service', 'العمل المسلّم', 'text'], ['url', 'رابط التسليم', 'url'], ['date', 'تاريخ التسليم', 'date'], ['notes', 'ملاحظات للطالب', 'textarea']] },
  payments: { fields: [['service', 'الخدمة', 'text'], ['amount', 'إجمالي قيمة الخدمة', 'number']] }
};

export const hasStudentWork = procedure => Boolean(procedure?.code && Object.hasOwn(schemas, procedure.code));

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const toCents = amount => Math.round(Number(amount) * 100);
const money = cents => (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const standards = Object.entries(standardGroups).flatMap(([group, titles]) => titles.map(title => `${group} — ${title}`));
const validUrl = input => {
  try { return ['https:', 'http:'].includes(new URL(input).protocol); } catch { return false; }
};

export function mountStudentWork(root, student, procedure, assessment, helpers) {
  const { api, esc, saveBlob, copyText, articleId, complete } = helpers;
  const code = procedure.code;
  const schema = schemas[code];
  const endpoint = `/students/${student.id}/work/${procedure.id}`;
  const formFields = schema.sections
    ? [['title', 'عنوان العمل', 'text'], ...schema.sections.map(([key, label]) => [key, label, 'textarea'])]
    : schema.fields;
  let revision;
  let files = [];
  let assignments = Object.create(null);
  let payments = [];
  let done = student.procedureIds.includes(procedure.id);
  let generation;

  const fieldHtml = ([key, label, type]) => `<label class="sw-field ${type === 'textarea' ? 'sw-wide' : ''}">
    <span>${esc(label)}</span>
    ${type === 'textarea'
      ? `<textarea name="${key}" dir="auto" rows="4" maxlength="${code === 'presentation' ? 480 : code === 'article' ? 160000 : 12000}"></textarea>`
      : `<input name="${key}" type="${type}" dir="auto" ${type === 'number' ? 'min="0" max="9999999999" step="0.01"' : 'maxlength="200"'}>`}
  </label>`;

  root.innerHTML = `
    <div class="ph sw-header"><div><h1>${esc(procedure.name)}</h1><p>${esc(student.name)}${student.academicId ? ` · ${esc(student.academicId)}` : ''}</p></div>
      <span class="b b-g sw-done" ${done ? '' : 'hidden'}>✓ مُنجز</span>
    </div>
    <p class="sw-load" role="status">جارٍ تحميل بيانات الإجراء…</p>
    <form class="sw-form" hidden>
      ${schema.checks ? `<fieldset class="card sw-checks"><legend>قائمة التحقق</legend>${schema.checks.map((text, index) => `<label><input type="checkbox" name="check-${index}"> ${esc(text)}</label>`).join('')}</fieldset>` : ''}
      ${code === 'article' ? `<section class="card sw-compose">
        <label class="sw-field"><span>عنوان المقالة</span><input name="title" dir="auto" maxlength="200"></label>
        <p>اكتب العنوان واضغط Enter لتوليد ١٥٠٠ كلمة داخل المتصفح. أول استخدام يحتاج إنترنت لتنزيل النموذج (نحو ٥١٢ ميغابايت).</p>
        <div class="sw-toolbar">
          <button type="button" class="btn btn-n" data-work="generate">اقتراح مقالة كاملة</button>
          <button type="button" class="btn btn-r sw-stop" data-work="stop" hidden>إيقاف التوليد</button>
        </div>
        <div class="sw-progress" role="status">
          <span class="sw-progress-label">٠ من ١٥٠٠ كلمة</span>
          <progress max="${articleTarget}" value="0" aria-label="تقدّم كتابة المقالة"></progress>
          <small class="sw-model-status"></small>
        </div>
        <label class="sw-field"><span>ملخص المادة الخام للمقالة</span>
          <textarea name="brief" rows="4" maxlength="12000" dir="auto" placeholder="ضع كل معلومة في سطر واكتب نوعها. مثال: المنهجية: مقابلات مع ٦ معلمين."></textarea></label>
        <p>ابدأ السطور باسم القسم مثل المقدمة، سؤال البحث، المنهجية، النتائج، التوصيات، أو المراجع.</p>
        <button type="button" class="btn btn-n" data-work="draft">تكوين مسودة من الملخص</button>
      </section>` : ''}
      ${code === 'presentation' && articleId ? `<section class="card sw-toolbar">
        <p class="en-grow">حوّل أقسام المقالة المحفوظة إلى شرائح قابلة للتعديل.</p>
        <button type="button" class="btn btn-n" data-work="from-article">إنشاء شرائح من المقالة</button>
      </section>` : ''}
      <section class="card sw-grid">${formFields.filter(([key]) => code !== 'article' || key !== 'title').map(fieldHtml).join('')}</section>
      ${schema.drive ? `<section class="card sw-drive">
        <div class="sw-toolbar"><h2>ملفات الطالب</h2><button type="button" class="btn btn-n" data-work="scan">جلب من Google Drive</button>
          ${code === 'organize' ? '<button type="button" class="btn btn-gh" data-work="csv">تنزيل كشف التصنيف CSV</button>' : ''}
        </div>
        ${validUrl(student.googleDriveUrl) ? `<a href="${esc(student.googleDriveUrl)}" target="_blank" rel="noopener noreferrer">فتح مجلد Google Drive</a>` : ''}
        ${validUrl(student.filesFolderUrl) ? `<a href="${esc(student.filesFolderUrl)}" target="_blank" rel="noopener noreferrer">فتح مجلد الملفات المسجّل</a>` : ''}
        ${code === 'organize' && assessment ? `<a href="#/actions/${assessment.id}/students/${student.id}">فتح أداة ترتيب ورفع مجلدات OneDrive</a>` : ''}
        <p class="sw-inventory"></p><div class="sw-files"></div>
      </section>` : ''}
      ${code === 'payments' ? `<section class="card">
        <div class="sw-toolbar"><h2>سجل الدفعات</h2><button type="button" class="btn btn-gh" data-work="payment">إضافة دفعة</button></div>
        <p class="sw-totals" aria-live="polite"></p><div class="sw-payments"></div>
      </section>` : ''}
      <div class="sw-toolbar">
        <button class="btn btn-g" type="submit">حفظ</button>
        ${schema.export ? `<button class="btn btn-n" type="button" data-work="export">إنشاء مسودة وتنزيل ${schema.export}</button>` : ''}
        ${code === 'presentation' ? '<button class="btn btn-gh" type="button" data-work="poster">تنزيل بوستر قابل للطباعة</button>' : ''}
        ${code === 'delivery' ? '<button class="btn btn-n" type="button" data-work="message">نسخ رسالة التسليم</button>' : ''}
        <button class="btn btn-gh sw-complete" type="button" data-work="complete" ${done ? 'hidden' : ''}>حفظ وتم الإنجاز</button>
      </div>
    </form>`;

  const form = root.querySelector('form');
  const load = root.querySelector('.sw-load');
  const field = key => form.elements.namedItem(key);
  const value = key => field(key).value.trim();

  function renderFiles() {
    if (!schema.drive) return;
    const list = root.querySelector('.sw-files');
    list.replaceChildren();
    const items = new Map(files.map(file => [file.id, file]));
    for (const [id, item] of Object.entries(assignments)) if (!items.has(id)) items.set(id, { id, label: item.label });
    let assigned = 0;
    for (const item of items.values()) {
      const row = document.createElement('div');
      row.className = 'sw-file';
      const name = document.createElement('span');
      name.textContent = item.label;
      row.append(name);
      if (code === 'organize') {
        const select = document.createElement('select');
        select.setAttribute('aria-label', `معيار ${item.label}`);
        select.replaceChildren(new Option('غير مصنّف', ''), ...standards.map(standard => new Option(standard)));
        select.value = assignments[item.id]?.standard ?? '';
        if (select.value) assigned++;
        select.addEventListener('change', () => {
          if (select.value) assignments[item.id] = { label: item.label, standard: select.value };
          else delete assignments[item.id];
          updateInventory(items.size, Object.keys(assignments).length);
        });
        row.append(select);
      }
      list.append(row);
    }
    updateInventory(items.size, assigned);
  }

  function updateInventory(count, assigned) {
    root.querySelector('.sw-inventory').textContent = code === 'organize'
      ? `المصنّفة: ${assigned} · غير المصنّفة: ${count - assigned}`
      : `الملفات الموجودة في Google Drive: ${count}`;
  }

  function renderPayments() {
    const table = root.querySelector('.sw-payments');
    table.innerHTML = payments.map((payment, index) => `<div class="sw-payment">
      <label class="sw-field"><span>التاريخ</span><input type="date" value="${esc(payment.date)}" data-payment="${index}" data-property="date" required></label>
      <label class="sw-field"><span>المبلغ المدفوع</span><input type="number" min="0.01" max="9999999999" step="0.01" value="${esc(payment.amount)}" data-payment="${index}" data-property="amount" required></label>
      <label class="sw-field"><span>ملاحظة الدفعة</span><input value="${esc(payment.note)}" data-payment="${index}" data-property="note" maxlength="200"></label>
      <button type="button" class="btn btn-r" data-work="remove-payment" data-index="${index}">إزالة الدفعة</button>
    </div>`).join('');
    renderTotals();
  }

  function renderTotals() {
    const paid = payments.reduce((total, payment) => total + (toCents(payment.amount) || 0), 0);
    const remaining = (toCents(value('amount')) || 0) - paid;
    root.querySelector('.sw-totals').textContent = `رصيد الطالب المسجّل: ${money(toCents(student.balance))} · مجموع الدفعات: ${money(paid)} · ${remaining < 0 ? 'دفعة زائدة' : 'المتبقي للخدمة'}: ${money(Math.abs(remaining))}`;
  }

  function readData() {
    const details = Object.fromEntries(formFields.map(([key]) => [key, value(key)]));
    if (code === 'article') details.brief = value('brief');
    if (schema.checks) details.checks = schema.checks.map((_, index) => field(`check-${index}`).checked);
    if (schema.drive) details.files = files;
    if (code === 'organize') details.assignments = assignments;
    if (code === 'payments') details.payments = payments.map(payment => ({ ...payment }));
    return details;
  }

  async function save() {
    const result = await api('PUT', endpoint, { revision, data: readData() });
    revision = result.revision;
  }

  function validateCompletion() {
    if (schema.checks && !schema.checks.every((_, index) => field(`check-${index}`).checked))
      throw new Error('أكمل عناصر قائمة التحقق قبل تسجيل الإنجاز.');
    if (code === 'review' && !validUrl(value('url'))) throw new Error('أدخل رابط ملف الإنجاز.');
    if (code === 'organize' && (!files.length || files.some(file => !assignments[file.id])))
      throw new Error('اجلب الملفات وصنّفها قبل تسجيل الإنجاز.');
    if (code === 'delivery' && (!value('service') || !validUrl(value('url')) || !value('date')))
      throw new Error('أدخل العمل المسلّم والرابط وتاريخ التسليم.');
    if (code === 'payments' && (!value('service') || !value('amount')))
      throw new Error('أدخل اسم الخدمة وقيمتها.');
    if (schema.sections) documentPayload();
  }

  function documentPayload() {
    const title = value('title');
    const sections = schema.sections.map(([key, heading]) => ({ heading, body: value(key) }));
    if (!title || !sections.some(section => section.body)) throw new Error('أدخل عنوانًا ونصًا في قسم واحد على الأقل.');
    return { title, sections };
  }

  async function guarded(action) {
    if (form.dataset.busy) return;
    form.dataset.busy = '1';
    form.inert = true;
    try { await action(); }
    catch (error) { toast.error('تعذّر إكمال العملية', esc(error.message)); }
    finally {
      delete form.dataset.busy;
      form.inert = false;
    }
  }

  function showArticleProgress() {
    if (code !== 'article') return;
    const count = countDraftWords(value);
    const progress = root.querySelector('.sw-progress');
    progress.querySelector('progress').value = count;
    progress.querySelector('span').textContent = `${count.toLocaleString('ar')} كلمة من أصل ${articleTarget.toLocaleString('ar')}`;
    const start = root.querySelector('[data-work=generate]');
    start.textContent = count > 0 && count < articleTarget ? 'استكمال المسودة' : 'اقتراح مقالة كاملة';
  }

  async function startArticle() {
    if (form.dataset.busy) return;
    const title = value('title');
    if (!title) { toast.warning('مسودة المقالة', 'أدخل عنوان المقالة أولًا.'); return; }
    if (countDraftWords(value) >= articleTarget) {
      toast.info('مسودة المقالة', 'المقالة تحتوي بالفعل على ١٥٠٠ كلمة على الأقل.');
      return;
    }
    const control = new AbortController();
    generation = control;
    form.dataset.busy = '1';
    const stop = root.querySelector('[data-work=stop]');
    const disabled = [...form.querySelectorAll('input, textarea, button')].filter(node => node !== stop && !node.disabled);
    disabled.forEach(node => { node.disabled = true; });
    stop.hidden = false;
    const modelStatus = root.querySelector('.sw-model-status');
    modelStatus.textContent = 'جارٍ تجهيز نموذج الكتابة…';
    let lastPercent = -1;
    const onNavigate = () => control.abort();
    window.addEventListener('hashchange', onNavigate, { once: true });
    const onUnload = event => { event.preventDefault(); };
    window.addEventListener('beforeunload', onUnload);
    let changed = false;
    let frame = null;
    try {
      await generateArticle({
        title, brief: value('brief'), read: value, signal: control.signal,
        onProgress(update) {
          if (update.type === 'writing') {
            modelStatus.textContent = 'جارٍ كتابة الفقرة التالية…';
          } else if (typeof update.percent === 'number' && lastPercent !== update.percent) {
            lastPercent = update.percent;
            modelStatus.textContent = `جارٍ تنزيل النموذج على هذا الجهاز… ${update.percent}%`;
          }
        },
        append(key, paragraph) {
          const input = field(key);
          input.value += (input.value.trim() ? '\n\n' : '') + paragraph;
          changed = true;
          if (frame == null) frame = requestAnimationFrame(() => { frame = null; showArticleProgress(); });
        },
        async checkpoint() { await save(); changed = false; }
      });
      if (!value('references')) {
        field('references').value = 'أضف المراجع التي تحققت منها فعليًا بعد مراجعة هذه المسودة. لا تُعَد الأمثلة والنتائج الافتراضية مصادر أو نتائج ميدانية.';
        await save();
      }
      toast.success('المسودة جاهزة', `تم اقتراح ${countDraftWords(value).toLocaleString('ar')} كلمة قابلة للتعديل.`);
    } catch (error) {
      if (control.signal.aborted) {
        try { if (changed) await save(); }
        catch (saveError) { toast.error('تعذّر حفظ آخر فقرة', esc(saveError.message)); }
        if (root.isConnected) toast.info('تم إيقاف التوليد', 'يمكنك تعديل المسودة أو استكمالها.');
      } else toast.error('توقّف توليد المسودة', esc(error.message));
    } finally {
      window.removeEventListener('hashchange', onNavigate);
      window.removeEventListener('beforeunload', onUnload);
      if (frame != null) cancelAnimationFrame(frame);
      stop.hidden = true;
      modelStatus.textContent = '';
      disabled.forEach(node => { node.disabled = false; });
      delete form.dataset.busy;
      generation = undefined;
      showArticleProgress();
    }
  }

  if (code === 'article') {
    field('title').addEventListener('change', () => {
      if (value('title') && countDraftWords(value) === 0) void startArticle();
    });
    field('title').addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); void startArticle(); }
    });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    void guarded(async () => {
      await save();
      toast.success('تم حفظ الإجراء', esc(student.name));
    });
  });

  form.addEventListener('input', event => {
    if (code === 'article') showArticleProgress();
    if (code !== 'payments') return;
    const input = event.target;
    const { payment, property } = input.dataset;
    if (payment !== undefined) payments[Number(payment)][property] = input.value;
    if (input.name === 'amount' || property === 'amount') renderTotals();
  });

  form.addEventListener('click', event => {
    const button = event.target.closest('[data-work]');
    if (!button) return;
    const action = button.dataset.work;
    if (action === 'stop') { generation?.abort(); return; }
    if (form.dataset.busy) return;
    if (action === 'generate') { void startArticle(); return; }
    if (action === 'payment') {
      payments.push({ date: today(), amount: '', note: '' });
      renderPayments();
      root.querySelector('.sw-payment:last-child input[type=number]').focus();
    } else if (action === 'remove-payment') {
      if (confirm('إزالة هذه الدفعة من مسودة السجل؟')) {
        payments.splice(Number(button.dataset.index), 1);
        renderPayments();
      }
    } else if (action === 'scan') {
      void guarded(async () => {
        if (!student.googleDriveUrl) throw new Error('أضف رابط Google Drive في بطاقة الطالب أولًا.');
        files = await listPortfolioDriveFiles(student.googleDriveUrl.trim());
        renderFiles();
        toast.success('تم جلب ملفات الطالب', `عدد الملفات: ${files.length}`);
      });
    } else if (action === 'csv') {
      const rows = Object.values(assignments);
      if (!rows.length) { toast.warning('كشف التصنيف', 'صنّف ملفًا واحدًا على الأقل.'); return; }
      const cell = value => `"${(/^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" : "") + value.replaceAll('"', '""')}"`;
      const csv = ['الملف,المعيار', ...rows.map(row => [row.label, row.standard].map(cell).join(','))].join('\r\n');
      saveBlob(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }), 'luqa-evidence.csv');
    } else if (action === 'draft') {
      void guarded(() => {
        const prefixes = {
          'المقدمة': 'introduction', 'الخلفية': 'introduction', 'سؤال البحث': 'question', 'المشكلة': 'question',
          'المنهجية': 'method', 'النتائج': 'findings', 'المناقشة': 'findings',
          'الخلاصة': 'conclusion', 'التوصيات': 'conclusion', 'المراجع': 'references'
        };
        const sentences = {
          introduction: 'خلفية الموضوع', question: 'يركّز هذا العمل على السؤال الآتي',
          method: 'استند العمل إلى', findings: 'أظهرت المادة التي جُمعت ما يأتي',
          conclusion: 'في ضوء النتائج، يقترح العمل ما يأتي'
        };
        const parts = Object.create(null);
        let last = 'introduction';
        for (const line of value('brief').split(/\r?\n/)) {
          const match = line.match(/^\s*([^:：]+)[:：]\s*(.+)$/);
          const key = match && Object.hasOwn(prefixes, match[1].trim()) ? prefixes[match[1].trim()] : null;
          if (key) last = key;
          const text = (key ? match[2] : line).trim();
          if (text) (parts[last] ??= []).push(text);
        }
        if (!Object.keys(parts).length) throw new Error('أدخل مادة المقالة أولًا.');
        let filled = 0;
        for (const [key, lines] of Object.entries(parts)) {
          if (value(key)) continue;
          field(key).value = [sentences[key] ? `${sentences[key]}:` : '', ...lines].filter(Boolean).join('\n');
          filled++;
        }
        if (!filled) throw new Error('الأقسام المطابقة تحتوي على نص. امسح القسم الذي تريد إعادة تكوينه.');
        toast.success('تم تكوين مسودة المقالة', 'راجع النص والأقسام قبل التنزيل.');
      });
    } else if (action === 'from-article') {
      void guarded(async () => {
        const article = await api('GET', `/students/${student.id}/work/${articleId}`);
        if (!article.revision || !articleSections.some(([key]) => article.data[key]))
          throw new Error('احفظ مادة المقالة لهذا الطالب أولًا.');
        if (!value('title')) field('title').value = article.data.title ?? '';
        let filled = 0;
        for (const [key] of slideSections) {
          if (value(key) || typeof article.data[key] !== 'string') continue;
          const text = article.data[key].trim();
          if (!text) continue;
          const excerpt = text.match(/^.{1,476}(?=\s|$)/s)?.[0] ?? text.slice(0, 476);
          field(key).value = excerpt.length < text.length ? `${excerpt.trimEnd()}…` : excerpt;
          filled++;
        }
        if (!filled) throw new Error('الأقسام المطابقة تحتوي على نص. امسح الشريحة التي تريد إعادة تكوينها.');
        toast.success('تم تجهيز الشرائح من المقالة', 'راجع النصوص المختصرة قبل التنزيل.');
      });
    } else if (action === 'poster') {
      if (!form.reportValidity()) return;
      void guarded(() => {
        const { title, sections } = documentPayload();
        const html = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
          <title>${esc(title)}</title><style>
          @page{size:A3 landscape;margin:15mm}body{font:18px Arial,sans-serif;color:#173b60;margin:24px}
          header{border-bottom:4px solid #173b60;padding-bottom:12px}main{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:18px}
          section{border:1px solid #7694af;padding:14px;break-inside:avoid}section p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55}
          @media screen and (max-width:760px){main{grid-template-columns:1fr}}
          </style><header><h1>${esc(title)}</h1><p>${esc(student.name)}</p></header><main>
          ${sections.filter(section => section.body).map(({ heading, body }) => `<section><h2>${esc(heading)}</h2><p>${esc(body)}</p></section>`).join('')}
          </main></html>`;
        saveBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), 'بوستر-لقى.html');
        toast.success('تم تجهيز البوستر', 'افتحه في المتصفح للطباعة.');
      });
    } else if (action === 'export') {
      if (!form.reportValidity()) return;
      void guarded(async () => {
        const payload = documentPayload();
        const blob = await api('POST', `${endpoint}/document`, payload, { blob: true });
        saveBlob(blob, code === 'article' ? 'luqa-article.docx' : 'عرض-لقى.pptx');
        toast.success('تم تجهيز المسودة', 'يمكنك فتح الملف ومراجعة المحتوى.');
      });
    } else if (action === 'message') {
      void guarded(async () => {
        if (!value('service') || !validUrl(value('url'))) throw new Error('أدخل اسم العمل ورابط التسليم أولًا.');
        const text = [`مرحبًا ${student.name}،`, `تم تجهيز ${value('service')}.`, `رابط التسليم: ${value('url')}`, value('notes'), 'مع التحية، لُقى'].filter(Boolean).join('\n');
        if (!await copyText(text)) throw new Error('تعذّر نسخ الرسالة.');
        toast.success('تم نسخ رسالة التسليم', 'الرسالة جاهزة للمشاركة مع الطالب.');
      });
    } else if (action === 'complete' && form.reportValidity()) {
      void guarded(async () => {
        validateCompletion();
        await save();
        await complete();
        done = true;
        root.querySelector('.sw-done').hidden = false;
        button.hidden = true;
        toast.success('تم حفظ الإجراء وتسجيل الإنجاز', esc(student.name));
      });
    }
  });

  api('GET', endpoint).then(result => {
    revision = result.revision;
    const data = result.data;
    for (const [key] of formFields) field(key).value = typeof data[key] === 'string' ? data[key] : '';
    if (code === 'article') field('brief').value = typeof data.brief === 'string' ? data.brief : '';
    if (schema.checks) schema.checks.forEach((_, index) => { field(`check-${index}`).checked = data.checks?.[index] === true; });
    if (code === 'delivery' && !field('date').value) field('date').value = today();
    if (schema.drive) {
      files = Array.isArray(data.files) ? data.files : [];
      assignments = Object.assign(Object.create(null), data.assignments);
      renderFiles();
    }
    if (code === 'payments') {
      payments = Array.isArray(data.payments) ? data.payments : [];
      renderPayments();
    }
    load.hidden = true;
    form.hidden = false;
    showArticleProgress();
  }).catch(error => { load.textContent = error.message; });
}
