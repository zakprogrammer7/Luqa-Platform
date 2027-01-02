const plan = [
  { key: 'introduction', label: 'المقدمة', words: 230, topics: ['خلفية الموضوع وتعريف مفاهيمه', 'أهمية الموضوع في السياق التعليمي'] },
  { key: 'question', label: 'المشكلة وسؤال البحث', words: 260, topics: ['المشكلة ومظاهرها وأسبابها المحتملة', 'سؤال البحث وأهداف المقالة وحدودها'] },
  { key: 'method', label: 'المنهجية المقترحة', words: 300, topics: ['المنهج المقترح وأدوات جمع الأدلة', 'التنفيذ وأخلاقيات البحث', 'تحليل البيانات والتحقق من النتائج'] },
  { key: 'findings', label: 'التحليل والمناقشة', words: 460, topics: ['إطار تحليل الأدلة', 'أمثلة تطبيقية افتراضية وحدودها', 'الآثار على المعلم والمتعلم', 'العوائق وطرق تقويم التحسن'] },
  { key: 'conclusion', label: 'الخلاصة والتوصيات', words: 250, topics: ['تلخيص الاستنتاجات المشروطة', 'التوصيات العملية ومؤشرات المتابعة'] }
];
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ar', { granularity: 'word' }) : null;
const wordCount = value => segmenter
  ? Array.from(segmenter.segment(value)).filter(part => part.isWordLike).length
  : (value.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)?.length ?? 0);
export const articleTarget = plan.reduce((total, section) => total + section.words, 0);
export const countDraftWords = read => plan.reduce((count, { key }) => count + wordCount(read(key)), 0);

let worker;
let nextId = 0;

function requestChunk(prompt, signal, onProgress) {
  signal.throwIfAborted();
  worker ??= new Worker(new URL('./article-model.worker.js', import.meta.url), { type: 'module' });
  const current = worker;
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    function cleanup() {
      current.removeEventListener('message', onMessage);
      current.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    }
    function dispose() {
      current.terminate();
      if (worker === current) worker = undefined;
    }
    function onAbort() {
      cleanup();
      dispose();
      reject(signal.reason);
    }
    function onError() {
      cleanup();
      dispose();
      reject(new Error('تعذّر تشغيل نموذج الكتابة في المتصفح. حدّث المتصفح أو جرّب Chrome أو Edge.'));
    }
    function onMessage({ data }) {
      if (data.type === 'loading' || (data.id === id && data.type === 'writing')) {
        onProgress(data);
        return;
      }
      if (data.id !== id) return;
      cleanup();
      if (data.type === 'result') resolve(data.text);
      else {
        console.warn('LUQA browser model:', data.message);
        reject(new Error('تعذّر تحميل نموذج الكتابة أو تشغيله. تحقّق من اتصال الإنترنت ومساحة الجهاز، ثم جرّب الاستكمال.'));
      }
    }
    current.addEventListener('message', onMessage);
    current.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    current.postMessage({ id, prompt });
  });
}

const fingerprint = text => text.normalize('NFKC').replace(/[\p{P}\p{M}]/gu, '').replace(/\s+/g, ' ').trim();
const sentences = text => (text.match(/[^.!?؟\n]+[.!?؟]*|\n+/g) ?? []).map(part => part.trim()).filter(Boolean);
function cleanSentences(text) {
  return sentences(text.replace(/<\/?think>/gi, '').replace(/^\s*#+\s+.*$/gm, '').replace(/^[\s>*•-]+/gm, ''))
    .filter(sentence => wordCount(sentence) >= 7 && /\p{Script=Arabic}/u.test(sentence));
}

export async function generateArticle({ title, brief, read, append, checkpoint, signal, onProgress }) {
  const seen = new Set(plan.flatMap(({ key }) => sentences(read(key)).map(fingerprint)));
  for (const section of plan) {
    let misses = 0;
    let count = wordCount(read(section.key));
    while (count < section.words) {
      signal.throwIfAborted();
      const topicIndex = Math.min(section.topics.length - 1, Math.floor(count * section.topics.length / section.words));
      const topic = section.topics[topicIndex];
      const goal = Math.max(65, Math.min(145, section.words - count + 10));
      const recent = sentences(read(section.key)).slice(-2).join(' ').slice(-550);
      const prompt = [
        `عنوان المقالة: ${JSON.stringify(title)}.`,
        `اكتب فقرة عربية أكاديمية في قسم «${section.label}» عن «${topic}»، حوالي ${goal} كلمة.`,
        brief ? `مادة يزود بها الكاتب: ${JSON.stringify(brief.slice(0, 1000))}.` : '',
        recent ? `تابع هذه الفكرة دون أن تكرر الجمل: ${JSON.stringify(recent)}.` : '',
        'اكتب محتوى جديدًا مرتبطًا بالعنوان، مع مثال محدد عندما يكون مناسبًا. ابدأ مباشرة بالفكرة، من دون عنوان أو قائمة. لا تخترع مراجع أو نتائج ميدانية. اذكر صراحةً أن الأمثلة افتراضية عند استخدامها.'
      ].filter(Boolean).join('\n');

      const output = await requestChunk(prompt, signal, onProgress);
      signal.throwIfAborted();
      const accepted = [];
      for (const sentence of cleanSentences(output)) {
        const key = fingerprint(sentence);
        if (seen.has(key)) continue;
        seen.add(key);
        accepted.push(sentence);
        count += wordCount(sentence);
        if (count >= section.words) break;
      }
      if (accepted.length) {
        append(section.key, accepted.join(' '));
        misses = 0;
        await checkpoint();
      } else if (++misses === 3) {
        throw new Error(`لم ينتج النموذج فقرة عربية جديدة في قسم «${section.label}». يمكنك تعديل ما حُفظ أو استكماله.`);
      }
    }
  }
}
