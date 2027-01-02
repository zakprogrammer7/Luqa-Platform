// Only model assets are fetched. Inference runs in this worker on the reader's device.
const library = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const model = 'onnx-community/Qwen2.5-0.5B-Instruct';
const revision = '516c8d04add8a80c5228f32102b57953b8d421a9';
let pipelinePromise;

function loadModel() {
  if (!pipelinePromise) {
    pipelinePromise = import(library).then(({ env, pipeline }) => {
      env.allowLocalModels = false;
      env.useBrowserCache = true;
      // A single WASM thread runs on ordinary HTTP loopback without cross-origin isolation.
      env.backends.onnx.wasm.numThreads = 1;
      return pipeline('text-generation', model, {
        revision, device: 'wasm', dtype: 'q8',
        progress_callback({ status, file, progress }) {
          if (status === 'progress' && file?.endsWith('.onnx') && Number.isFinite(progress)) {
            self.postMessage({ type: 'loading', percent: Math.floor(progress) });
          } else if (status === 'initiate') {
            self.postMessage({ type: 'loading' });
          }
        }
      });
    }).catch(error => {
      pipelinePromise = undefined;
      throw error;
    });
  }
  return pipelinePromise;
}

self.addEventListener('message', async ({ data: { id, prompt } }) => {
  try {
    const generate = await loadModel();
    self.postMessage({ id, type: 'writing' });
    const [output] = await generate([
      { role: 'system', content: 'أنت محرر مقالات باللغة العربية الفصحى. تكتب نصًا عربيًا متصلًا وتترك المراجع والنتائج غير المتحققة للمراجعة.' },
      { role: 'user', content: prompt }
    ], {
      max_new_tokens: 480, return_full_text: false, do_sample: true,
      temperature: 0.65, top_p: 0.9, repetition_penalty: 1.12
    });
    const generated = output?.generated_text;
    const text = Array.isArray(generated) ? generated.findLast(message => message.role === 'assistant')?.content : generated;
    if (typeof text !== 'string') throw new Error('The model did not return text.');
    self.postMessage({ id, type: 'result', text });
  } catch (error) {
    self.postMessage({ id, type: 'error', message: error.message });
  }
});
