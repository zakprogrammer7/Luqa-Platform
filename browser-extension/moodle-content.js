(() => {
  if (globalThis.__qrtaMoodleContentInstalled) return;
  globalThis.__qrtaMoodleContentInstalled = true;

  const MAX_FILE_BYTES = 40 * 1024 * 1024;
  const activeCollections = new Map();

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (
      message?.type === 'QRTA_CANCEL_COLLECTION' &&
      typeof message.requestId === 'string'
    ) {
      activeCollections.get(message.requestId)?.abort();
      sendResponse({ ok: true });
      return false;
    }

    if (message?.type === 'QRTA_LIST_COURSE_ASSIGNMENTS' && typeof message.requestId === 'string') {
      const controller = new AbortController();
      activeCollections.set(message.requestId, controller);
      listCourseAssignments(controller.signal)
        .then((course) => sendResponse({ ok: true, ...course }))
        .catch((error) => {
          if (controller.signal.aborted || error?.name === 'AbortError') {
            sendResponse({ ok: false, cancelled: true });
          } else {
            sendResponse({
              ok: false,
              error: error instanceof Error ? error.message : 'Could not retrieve QRTA assignments.',
            });
          }
        })
        .finally(() => {
          if (activeCollections.get(message.requestId) === controller) {
            activeCollections.delete(message.requestId);
          }
        });
      return true;
    }

    // LIST returns the submitted files of one assignment; DOWNLOAD returns the content of one file.
    const isList = message?.type === 'QRTA_LIST_SUBMISSION_FILES' && /^\d+$/.test(message.assignmentId || '');
    const isDownload = message?.type === 'QRTA_DOWNLOAD_SUBMISSION_FILE' && typeof message.url === 'string';
    if (typeof message?.requestId !== 'string' || (!isList && !isDownload)) return false;

    const controller = new AbortController();
    activeCollections.set(message.requestId, controller);
    (isList ? listSubmissionFiles(message.assignmentId, controller.signal) : downloadFile(message.url, controller.signal))
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => {
        if (controller.signal.aborted) {
          sendResponse({ ok: false, cancelled: true });
        } else {
          sendResponse({
            ok: false,
            signedOut: error?.signedOut === true,
            error: error instanceof Error ? error.message : 'Could not retrieve QRTA submissions.',
          });
        }
      })
      .finally(() => {
        if (activeCollections.get(message.requestId) === controller) {
          activeCollections.delete(message.requestId);
        }
      });
    return true;
  });

  function addAssignmentLinks(root, found) {
    for (const link of root.querySelectorAll('a[href*="mod/assign/view.php"]')) {
      let url;
      try {
        url = new URL(link.getAttribute('href'), location.origin);
      } catch {
        continue;
      }
      if (url.origin !== location.origin || !url.pathname.endsWith('/mod/assign/view.php')) continue;
      const id = url.searchParams.get('id');
      if (!/^\d+$/.test(id || '')) continue;
      const label = link.cloneNode(true);
      // Moodle hides the activity type ("Assignment") inside the link for screen readers.
      label.querySelectorAll('.accesshide, .sr-only, .visually-hidden').forEach((hidden) => hidden.remove());
      const title = (label.textContent || '').replace(/\s+/g, ' ').trim();
      const existing = found.get(id);
      if (!existing) {
        found.set(id, { id, title });
      } else {
        existing.title ||= title;
      }
    }
  }

  async function listCourseAssignments(signal) {
    const pageUrl = new URL(location.href);
    const courseId = pageUrl.searchParams.get('id');
    const found = new Map();
    addAssignmentLinks(document, found);
    let courseName = courseNameOf(document);

    if (/^\d+$/.test(courseId || '')) {
      const viewResponse = await fetchWithTimeout(new URL(`/course/view.php?id=${courseId}`, location.origin), {
        signal,
      });
      if (viewResponse.url.includes('/login/')) {
        throw new Error('Your QRTA session has expired. Sign in to the course tabs and try again.');
      }
      if (viewResponse.ok) {
        const html = await viewResponse.text();
        throwIfCancelled(signal);
        const coursePage = new DOMParser().parseFromString(html, 'text/html');
        addAssignmentLinks(coursePage, found);
        // The course page heading is the course's full name.
        courseName = courseNameOf(coursePage) || courseName;
      }
    }

    return { assignments: [...found.values()], courseName };
  }

  function courseNameOf(page) {
    return (page.querySelector('.page-header-headings h1, h1')?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  async function listSubmissionFiles(assignmentId, signal) {
    const assignmentUrl = new URL(`/mod/assign/view.php?id=${assignmentId}`, location.origin);
    const response = await fetchWithTimeout(assignmentUrl, { signal });
    failIfSignedOut(response);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const page = new DOMParser().parseFromString(await response.text(), 'text/html');
    throwIfCancelled(signal);
    const files = new Map();
    for (const link of page.querySelectorAll('a[href*="/assignsubmission_file/"]')) {
      const url = new URL(link.getAttribute('href'), assignmentUrl);
      if (url.origin !== location.origin || !url.pathname.includes('/assignsubmission_file/')) continue;
      // OneDrive does not accept these characters in a file name.
      const name = decodeURIComponent(url.pathname.split('/').pop() || '').replace(/[\\/:*?"<>|]/g, '_').trim();
      if (name && !files.has(url.href)) files.set(url.href, { name, url: url.href });
    }
    return { files: [...files.values()] };
  }

  async function downloadFile(href, signal) {
    const url = new URL(href);
    if (url.origin !== location.origin || !url.pathname.includes('/assignsubmission_file/')) {
      throw new Error('The file address is not valid.');
    }
    const response = await fetchWithTimeout(url.href, { signal, timeoutMs: 60000 });
    failIfSignedOut(response);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    throwIfCancelled(signal);
    if (blob.size > MAX_FILE_BYTES) throw new Error('The file is larger than 40 MB.');
    if (!blob.size) throw new Error('The file is empty.');
    return { base64: await blobToBase64(blob, signal) };
  }

  function failIfSignedOut(response) {
    if (!response.url.includes('/login/')) return;
    throw Object.assign(
      new Error('Your QRTA session has expired. Sign in to the course tabs and try again.'),
      { signedOut: true },
    );
  }

  function throwIfCancelled(signal) {
    if (signal.aborted) throw new DOMException('QRTA assignment collection cancelled.', 'AbortError');
  }

  function blobToBase64(blob, signal) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      const cleanup = () => signal.removeEventListener('abort', abortReader);
      const abortReader = () => reader.abort();
      if (signal.aborted) {
        reject(new DOMException('QRTA assignment collection cancelled.', 'AbortError'));
        return;
      }
      signal.addEventListener('abort', abortReader, { once: true });
      reader.onerror = () => {
        cleanup();
        reject(new Error('Could not read a downloaded file.'));
      };
      reader.onabort = () => {
        cleanup();
        reject(new DOMException('QRTA assignment collection cancelled.', 'AbortError'));
      };
      reader.onload = () => {
        cleanup();
        const dataUrl = reader.result;
        if (typeof dataUrl !== 'string') {
          reject(new Error('Could not encode a downloaded file.'));
          return;
        }
        resolve(dataUrl.slice(dataUrl.indexOf(',') + 1));
      };
      reader.readAsDataURL(blob);
    });
  }

  async function fetchWithTimeout(url, { signal, timeoutMs = 15000 }) {
    throwIfCancelled(signal);
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(onAbort, timeoutMs);
    try {
      return await fetch(url, { credentials: 'include', signal: controller.signal });
    } catch (error) {
      // A slow page is a failure to report, not the user pressing Stop.
      if (controller.signal.aborted && !signal.aborted) throw new Error('The QRTA site took too long to answer.');
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }
})();
