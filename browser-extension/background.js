importScripts('standards.js');

const COURSE_OVERVIEW_PREFIX = 'https://learn.eqrta.edu.jo/course/overview.php?id=';

class ImportCancelledError extends Error {}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'qrta-assessment-upload') {
    port.onMessage.addListener((message) => {
      if (message?.type !== 'start' || typeof message.requestId !== 'string') return;

      port.postMessage({ type: 'accepted', requestId: message.requestId });
      void uploadAssessmentDocument(port, message.requestId, message.file).catch((error) => {
        try {
          port.postMessage({
            type: 'failed',
            requestId: message.requestId,
            error: error instanceof Error ? error.message : 'Assessment document upload failed.',
          });
        } catch {
          // The Angular tab may have been closed while the upload was running.
        }
      });
    });
    return;
  }

  if (port.name !== 'qrta-assignment-import') return;

  let operation;
  // File contents arrive one message each: a single message may not exceed 64 MB.
  const contents = [];
  port.onMessage.addListener((message) => {
    if (message?.type === 'content' && typeof message.base64 === 'string') {
      contents.push(message.base64);
      return;
    }
    if (
      message?.type === 'cancel' &&
      operation &&
      message.requestId === operation.requestId
    ) {
      requestImportCancellation(port, operation, true);
      return;
    }
    if (message?.type !== 'start' || typeof message.requestId !== 'string' || operation) return;

    operation = {
      requestId: message.requestId,
      cancelled: false,
      phase: 'preparing',
      activeTabId: undefined,
    };
    port.postMessage({ type: 'accepted', requestId: message.requestId });
    // Without an upload the documents are only collected, for review in the app.
    const run = message.upload
      ? uploadPlan(port, message.requestId, operation, message.upload, contents)
        .then((drive) => port.postMessage({ type: 'complete', requestId: message.requestId, ...(drive ? { drive } : {}) }))
      : collectPlan(port, message.requestId, operation);
    void run.catch((error) => {
      try {
        if (operation.cancelled || error instanceof ImportCancelledError) {
          port.postMessage({ type: 'cancelled', requestId: message.requestId });
        } else {
          port.postMessage({
            type: 'failed',
            requestId: message.requestId,
            error: error instanceof Error ? error.message : 'QRTA assignment import failed.',
          });
        }
      } catch {
        // The Angular tab may have been closed while the import was running.
      }
    }).finally(() => {
      operation.phase = 'finished';
    });
  });

  port.onDisconnect.addListener(() => {
    if (operation) requestImportCancellation(port, operation, false);
  });
});

/*
function requestImportCancellation(port, operation, notify) {
  if (operation.cancelled) return;
  operation.cancelled = true;
  if (notify) {
    port.postMessage({ type: 'stopping', requestId: operation.requestId });
  }
  if (operation.phase === 'collect' && operation.activeTabId !== undefined) {
    void chrome.tabs.sendMessage(operation.activeTabId, {
      type: 'QRTA_CANCEL_COLLECTION',
      requestId: operation.requestId,
    }).catch((error) => {
      operation.cancelMessageError = error instanceof Error ? error.message : String(error);
    });
  }
}

*/



function requestImportCancellation(port, operation, notify) {
  if (operation.cancelled) return;
  operation.cancelled = true;
  if (notify) {
    port.postMessage({ type: 'stopping', requestId: operation.requestId });
  }
  if (operation.activeTabId !== undefined) {
    void chrome.tabs.sendMessage(operation.activeTabId, {
      type: 'QRTA_CANCEL_COLLECTION',
      requestId: operation.requestId,
    }).catch((error) => {
      operation.cancelMessageError = error instanceof Error ? error.message : String(error);
    });
  }
}


function throwIfImportCancelled(operation) {
  if (operation.cancelled) throw new ImportCancelledError('QRTA assignment import cancelled.');
}

function isCourseOverviewTab(tab) {
  if (typeof tab.url !== 'string' || tab.id === undefined) return null;
  if (!tab.url.startsWith(COURSE_OVERVIEW_PREFIX)) return null;
  let url;
  try {
    url = new URL(tab.url);
  } catch {
    return null;
  }
  const courseId = url.searchParams.get('id');
  if (!/^\d+$/.test(courseId || '')) return null;
  return { courseId, tabId: tab.id };
}

async function collectPlan(port, requestId, operation) {
  throwIfImportCancelled(operation);
  const tabs = await chrome.tabs.query({});
  const courseTabs = [];
  const seenCourseIds = new Set();

  const orderedTabs = [...tabs].sort(
    (left, right) => (left.windowId - right.windowId) || (left.index - right.index),
  );
  for (const tab of orderedTabs) {
    const courseTab = isCourseOverviewTab(tab);
    if (courseTab) {
      if (!seenCourseIds.has(courseTab.courseId)) {
        seenCourseIds.add(courseTab.courseId);
        courseTabs.push(courseTab);
      }
    }
  }

  if (!courseTabs.length) {
    throw new Error('Open the QRTA course overview tabs, then try again.');
  }

  operation.phase = 'collect';
  const courses = [];
  for (const courseTab of courseTabs) {
    throwIfImportCancelled(operation);
    operation.activeTabId = courseTab.tabId;
    const listed = await sendToTab(
      courseTab.tabId,
      { type: 'QRTA_LIST_COURSE_ASSIGNMENTS', requestId },
      'moodle-content.js',
    );
    throwIfImportCancelled(operation);
    if (listed?.cancelled) throw new ImportCancelledError('QRTA assignment import cancelled.');
    if (!listed?.ok || !Array.isArray(listed.assignments)) {
      throw new Error(listed?.error || `Could not read course ${courseTab.courseId}.`);
    }
    const assignments = listed.assignments.filter((assignment) => (
      assignment &&
      /^\d+$/.test(assignment.id)
    ));
    if (assignments.length) courses.push({ ...courseTab, assignments, courseName: listed.courseName || '' });
  }

  if (!courses.length) {
    throw new Error('No assignments were found on the open QRTA course overview tabs.');
  }

  const totalAssignments = courses.reduce((total, course) => total + course.assignments.length, 0);
  let completedAssignments = 0;
  const seenUrls = new Set();
  const skipped = [];
  let collectedFiles = 0;
  // Asks the course tab; a failure that is only about one item is returned, not thrown.
  const askCourse = async (tabId, message) => {
    let result;
    try {
      result = await sendToTab(tabId, { ...message, requestId }, 'moodle-content.js');
    } catch (error) {
      throwIfImportCancelled(operation);
      throw new Error('A QRTA course tab was closed or reloaded. Keep the tabs open and try again.');
    }
    throwIfImportCancelled(operation);
    if (result?.cancelled) throw new ImportCancelledError('QRTA assignment import cancelled.');
    if (result?.signedOut) throw new Error(result.error);
    return result ?? { ok: false };
  };
  port.postMessage({
    type: 'progress',
    requestId,
    stage: 'collect',
    completed: completedAssignments,
    total: totalAssignments,
    overallCompleted: completedAssignments,
    overallTotal: totalAssignments,
  });

  for (const course of courses) {
    operation.activeTabId = course.tabId;
    for (const assignment of course.assignments) {
      throwIfImportCancelled(operation);
      const details = { title: assignment.title || '', course: course.courseName };
      const listed = await askCourse(course.tabId, { type: 'QRTA_LIST_SUBMISSION_FILES', assignmentId: assignment.id });
      if (!listed.ok) skipped.push({ ...details, name: '', reason: listed.error || 'The file could not be downloaded.' });

      for (const { name, url } of listed.files ?? []) {
        if (seenUrls.has(url)) continue;
        seenUrls.add(url);
        const downloaded = await askCourse(course.tabId, { type: 'QRTA_DOWNLOAD_SUBMISSION_FILE', url });
        if (!downloaded.ok) {
          skipped.push({ ...details, name, reason: downloaded.error || 'The file could not be downloaded.' });
          continue;
        }
        const codes = globalThis.qrtaStandardsFor({ assignmentId: assignment.id, title: assignment.title, name });
        // One message per file: a single message may not exceed 64 MB.
        port.postMessage({ type: 'file', requestId, file: { ...details, name, codes, base64: downloaded.base64 } });
        collectedFiles++;
      }
      completedAssignments++;
      port.postMessage({
        type: 'progress',
        requestId,
        stage: 'collect',
        completed: completedAssignments,
        total: totalAssignments,
        overallCompleted: completedAssignments,
        overallTotal: totalAssignments,
      });
    }
  }

  throwIfImportCancelled(operation);
  if (!collectedFiles && !skipped.length) {
    throw new Error('No submitted files were found in the open course tabs.');
  }

  port.postMessage({
    type: 'plan',
    requestId,
    plan: {
      skipped,
      standards: globalThis.QRTA_STANDARDS,
      titles: globalThis.QRTA_STANDARD_TITLES,
      tasks: globalThis.QRTA_STANDARD_TASKS,
    },
  });
}

// Creates exactly the folders and documents the user approved in the app.
async function uploadPlan(port, requestId, operation, upload, contents) {
  const isPath = (path) => Array.isArray(path) && path.every((name) => typeof name === 'string' && name);
  if (
    !Array.isArray(upload?.folders) || !upload.folders.every(isPath) ||
    !Array.isArray(upload.files) || !upload.files.every((file) => file && isPath(file.path) && typeof contents[file.content] === 'string')
  ) {
    throw new Error('The folder structure received from the app is not valid.');
  }

  const tabs = await chrome.tabs.query({});
  const oneDriveTab = tabs.find((tab) => (
    tab.id !== undefined && /^https:\/\/qrtateach-my\.sharepoint\.com\/my/.test(tab.url || '')
  ))?.id;
  if (oneDriveTab === undefined) throw new Error('Open your signed-in OneDrive tab, then try again.');

  operation.phase = 'upload';
  operation.activeTabId = oneDriveTab;
  const folderGroups = groupFolders(upload.folders);
  const total = upload.files.length;
  const shares = Array.isArray(upload.share?.items) ? upload.share.items : [];
  let completedShares = 0;
  let completedFolderGroups = 0;
  let completedFiles = 0;
  const reportUploadProgress = () => port.postMessage({
    type: 'progress',
    requestId,
    stage: 'upload',
    completed: completedFiles,
    total,
    overallCompleted: completedFolderGroups + completedFiles + completedShares,
    overallTotal: folderGroups.length + total + shares.length,
  });
  reportUploadProgress();

  for (const group of folderGroups) {
    throwIfImportCancelled(operation);
    const result = await sendToTab(
      oneDriveTab,
      { type: 'QRTA_ENSURE_FOLDERS', ...group, fast: upload.fast === true },
      'onedrive-content.js',
    );
    if (!result?.ok) throw new Error(result?.error || 'Could not create the folders in OneDrive.');
    completedFolderGroups++;
    reportUploadProgress();
  }

  const failures = [];
  for (const { content, ...details } of upload.files) {
    const file = { ...details, base64: contents[content] };
    throwIfImportCancelled(operation);
    try {
      const result = await sendToTab(oneDriveTab, { type: 'QRTA_UPLOAD_ASSIGNMENT', file, fast: upload.fast === true }, 'onedrive-content.js');
      if (!result?.ok) failures.push(`${file.name}: ${result?.error || 'upload failed'}`);
    } catch (error) {
      if (operation.cancelled) throw new ImportCancelledError('QRTA assignment import cancelled.');
      failures.push(`${file.name}: ${error instanceof Error ? error.message : 'upload failed'}`);
    }
    throwIfImportCancelled(operation);
    completedFiles++;
    reportUploadProgress();
  }

  if (failures.length) {
    throw new Error(`Some assignment files could not be uploaded: ${failures.join('; ')}`);
  }

  // The files are in place: a refused share is reported, it does not undo the upload.
  const links = {};
  for (const { key, path, isFile } of shares) {
    throwIfImportCancelled(operation);
    let result;
    try {
      result = await sendToTab(
        oneDriveTab,
        { type: 'QRTA_SHARE_VIEW_ONLY', audience: upload.share.audience, path, isFile: isFile === true },
        'onedrive-content.js',
      );
    } catch (error) {
      result = { error: error instanceof Error ? error.message : '' };
    }
    if (!result?.ok || !result.url) return { error: result?.error || 'OneDrive did not create the view-only link.' };
    links[key] = result.url;
    completedShares++;
    reportUploadProgress();
  }
  throwIfImportCancelled(operation);
  return shares.length ? { links } : undefined;
}

// One entry per parent folder (parents before children), with the folders it must contain.
function groupFolders(paths) {
  const groups = new Map();
  for (const path of paths) {
    path.forEach((name, depth) => {
      const parentPath = path.slice(0, depth);
      const key = JSON.stringify(parentPath);
      if (!groups.has(key)) groups.set(key, { parentPath, names: new Set() });
      groups.get(key).names.add(name);
    });
  }
  return [...groups.values()]
    .sort((left, right) => left.parentPath.length - right.parentPath.length)
    .map(({ parentPath, names }) => ({ parentPath, names: [...names] }));
}

async function uploadAssessmentDocument(port, requestId, file) {
  if (
    !file ||
    typeof file.name !== 'string' ||
    !file.name.toLowerCase().endsWith('.docx') ||
    /[\\/:<>\"|?*\u0000-\u001f]/.test(file.name) ||
    typeof file.base64 !== 'string' ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64) ||
    file.base64.length > 20_971_520
  ) {
    throw new Error('The generated document is not a valid Word file or exceeds the 15 MB limit.');
  }

  const tabs = await chrome.tabs.query({});
  const oneDriveTab = tabs.find((tab) => {
    if (typeof tab.url !== 'string' || tab.id === undefined) return false;
    const url = new URL(tab.url);
    return url.hostname === 'qrtateach-my.sharepoint.com' && url.pathname.startsWith('/my');
  });
  if (oneDriveTab?.id === undefined) {
    throw new Error('Open your signed-in OneDrive tab, then try again.');
  }

  const result = await sendToTab(
    oneDriveTab.id,
    {
      type: 'QRTA_UPLOAD_ASSESSMENT_DOCUMENT',
      file: {
        name: file.name,
        base64: file.base64,
        fast: file.fast === true,
        path: Array.isArray(file.path) && file.path.every((name) => typeof name === 'string' && name) ? file.path : [],
      },
    },
    'onedrive-content.js',
  );
  if (!result?.ok) {
    throw new Error(result?.error || 'Could not upload the assessment document to OneDrive.');
  }

  port.postMessage({ type: 'complete', requestId });
}

async function sendToTab(tabId, message, contentScript) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: [contentScript] });
    return chrome.tabs.sendMessage(tabId, message);
  }
}
