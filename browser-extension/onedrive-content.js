(() => {
  if (globalThis.__qrtaOneDriveContentInstalled) return;
  globalThis.__qrtaOneDriveContentInstalled = true;

  const fastRoot = 'معايير المعلمين';
  let fastLibrary = null;
  const fastFolders = new Set();

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const fast = message?.fast || message?.file?.fast;
    if (fast) {
      fastRequest(message)
        .then((result) => sendResponse({ ok: true, ...result }))
        .catch((error) => sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : 'The fast upload failed.',
        }));
      return true;
    }

    if (message?.type === 'QRTA_ENSURE_FOLDERS') {
      ensureFolders(message.parentPath, message.names)
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : 'Could not create the folders.',
        }));
      return true;
    }

    if (message?.type === 'QRTA_SHARE_VIEW_ONLY') {
      shareViewOnly(message)
        .then((url) => sendResponse({ ok: true, url }))
        .catch((error) => sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : 'OneDrive did not create the view-only link.',
        }));
      return true;
    }

    const isAssignment = message?.type === 'QRTA_UPLOAD_ASSIGNMENT';
    const isAssessment = message?.type === 'QRTA_UPLOAD_ASSESSMENT_DOCUMENT';
    if ((!isAssignment && !isAssessment) || !message.file) return false;

    const folderPath = isAssessment ? message.file.path ?? [] : message.file.path;
    uploadFile(message.file, folderPath)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : 'Could not upload the file to OneDrive.',
      }));
    return true;
  });

  // Fast upload: the SharePoint REST API with the signed-in session, without clicking the page.
  async function fastRequest(message) {
    if (message.type === 'QRTA_ENSURE_FOLDERS') {
      for (const name of message.names) await fastEnsureFolder([...message.parentPath, name]);
      return {};
    }
    const file = message.file;
    if (!file || !/^[^\\/]+$/.test(file.name) || typeof file.base64 !== 'string') {
      throw new Error('The received file is not valid.');
    }
    const upload = async () => {
      const folder = await fastEnsureFolder(file.path ?? []);
      const { web } = await fastConnect();
      await sharePoint(
        `${web}/_api/web/GetFolderByServerRelativePath(decodedurl=@p)/Files/AddUsingPath(decodedurl=@n,overwrite=true)` +
        `?@p=${quoted(folder)}&@n=${quoted(file.name)}`,
        { method: 'POST', body: base64ToBytes(file.base64) },
      );
    };
    try {
      await upload();
    } catch (error) {
      // A folder deleted since an earlier run is still remembered here: forget them and try again.
      if (error?.status !== 404) throw error;
      fastFolders.clear();
      await upload();
    }
    return {};
  }

  // SharePoint's numbers for its view-only links; the edit kinds (3 and 5) must never be added here.
  const viewLinkKinds = { organization: 2, anyone: 4 };

  // Creates, or finds again, the view-only link of one item inside the standards folder.
  async function shareViewOnly({ audience, path, isFile }) {
    const linkKind = Object.hasOwn(viewLinkKinds, audience) ? viewLinkKinds[audience] : undefined;
    if (
      !linkKind || !Array.isArray(path) || (isFile && !path.length) ||
      !path.every((name) => typeof name === 'string' && name && !name.includes('/') && name !== '.' && name !== '..')
    ) {
      throw new Error('The sharing request received from the app is not valid.');
    }
    const { web, path: library } = await fastConnect();
    const item = [library, fastRoot, ...path].join('/');
    const getter = isFile ? 'GetFileByServerRelativePath' : 'GetFolderByServerRelativePath';
    const result = await sharePoint(
      `${web}/_api/web/${getter}(decodedurl=@p)/ListItemAllFields/ShareLink?@p=${quoted(item)}`,
      {
        method: 'POST',
        contentType: 'application/json;charset=utf-8',
        body: JSON.stringify({ request: { createLink: true, emailData: null, settings: { expiration: null, linkKind } } }),
      },
    );
    const link = result?.sharingLinkInfo;
    if (!link?.Url) throw new Error('OneDrive did not create the view-only link.');
    if (link.LinkKind !== linkKind || link.IsEditLink !== false || !link.Url.startsWith(`${location.origin}/`)) {
      throw new Error('OneDrive returned a different kind of link, so it was not used.');
    }
    return link.Url;
  }

  // The user's own OneDrive site and the server path of its Documents library.
  async function fastConnect() {
    if (fastLibrary) return fastLibrary;
    const profile = await sharePoint(`${location.origin}/_api/SP.UserProfiles.PeopleManager/GetMyProperties`);
    const web = String(profile.PersonalUrl || '').replace(/\/$/, '');
    if (!web.startsWith(`${location.origin}/personal/`)) throw new Error('Could not find your OneDrive address.');
    const library = await sharePoint(`${web}/_api/web/defaultDocumentLibrary/rootFolder`);
    fastLibrary = { web, path: library.ServerRelativeUrl };
    return fastLibrary;
  }

  // Creates the missing folders of the path inside the standards folder and returns its server path.
  async function fastEnsureFolder(names) {
    const { web, path } = await fastConnect();
    let folder = path;
    for (const name of [fastRoot, ...names]) {
      if (typeof name !== 'string' || !name || name.includes('/') || name === '..') {
        throw new Error('The folder structure received from the app is not valid.');
      }
      folder = `${folder}/${name}`;
      if (fastFolders.has(folder)) continue;
      const address = `${web}/_api/web/GetFolderByServerRelativePath(decodedurl=@p)?@p=${quoted(folder)}`;
      const found = await sharePoint(address, { missingIsNull: true });
      if (!found?.Exists) {
        await sharePoint(`${web}/_api/web/folders/addUsingPath(decodedurl=@p)?@p=${quoted(folder)}`, { method: 'POST' });
      }
      fastFolders.add(folder);
    }
    return folder;
  }

  function quoted(value) {
    return encodeURIComponent(`'${value.replace(/'/g, "''")}'`);
  }

  async function sharePoint(url, { method = 'GET', body, contentType, missingIsNull = false } = {}) {
    const headers = { Accept: 'application/json;odata=nometadata' };
    if (contentType) headers['Content-Type'] = contentType;
    if (method === 'POST') headers['X-RequestDigest'] = await requestDigest(url.slice(0, url.indexOf('/_api/')));
    for (let attempt = 1; ; attempt += 1) {
      const response = await fetch(url, { method, headers, body, credentials: 'same-origin' });
      // SharePoint asks busy callers to slow down and says for how long.
      if ((response.status === 429 || response.status === 503) && attempt < 4) {
        const seconds = Number(response.headers.get('Retry-After')) || attempt * 5;
        await new Promise((resolve) => window.setTimeout(resolve, seconds * 1000));
        continue;
      }
      if (response.status === 404 && missingIsNull) return null;
      if (!response.ok) {
        const reason = (await response.json().catch(() => null))?.['odata.error']?.message?.value;
        throw Object.assign(
          new Error(`OneDrive refused the request (HTTP ${response.status}).${reason ? ` ${reason}` : ''}`),
          { status: response.status },
        );
      }
      return response.json();
    }
  }

  let digest = { web: '', value: '', expires: 0 };
  async function requestDigest(web) {
    if (digest.web === web && Date.now() < digest.expires) return digest.value;
    const response = await fetch(`${web}/_api/contextinfo`, {
      method: 'POST',
      headers: { Accept: 'application/json;odata=nometadata' },
      credentials: 'same-origin',
    });
    if (!response.ok) throw new Error(`OneDrive refused the request (HTTP ${response.status}).`);
    const info = await response.json();
    digest = { web, value: info.FormDigestValue, expires: Date.now() + (info.FormDigestTimeoutSeconds - 60) * 1000 };
    return digest.value;
  }

  async function uploadFile(file, folderPath) {
    if (location.hostname !== 'qrtateach-my.sharepoint.com') {
      throw new Error('The active OneDrive tab is not on the expected QRTA SharePoint site.');
    }
    if (!Array.isArray(folderPath)) {
      throw new Error(`No OneDrive folder was chosen for ${file?.name || 'a file'}.`);
    }
    if (
      !file ||
      typeof file.name !== 'string' ||
      !file.name ||
      typeof file.base64 !== 'string'
    ) {
      throw new Error('The received file is not valid.');
    }

    await openFolderPath(folderPath);
    const existed = !!findFileButton(file.name);

    await clickExactButton('Create or upload');
    await clickExactMenuItem('Files upload');
    const input = await waitFor(() => document.querySelector('input[type="file"]'));
    if (!input) throw new Error('OneDrive did not open its file upload control.');

    const bytes = base64ToBytes(file.base64);
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([bytes], file.name));
    input.files = dataTransfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));

    // OneDrive asks before overwriting. The file list can lag, so wait for that question
    // even when the file was not seen before the upload.
    const replaceButton = await waitFor(() => findReplaceButton(file.name), existed ? 30000 : 5000);
    if (replaceButton) {
      replaceButton.click();
      const accepted = await waitFor(() => !findReplaceButton(file.name), 30000);
      if (!accepted) throw new Error(`OneDrive did not replace ${file.name}.`);
      // Give the new version time to upload before the next file changes folders.
      await new Promise((resolve) => window.setTimeout(resolve, 3000));
      return { replaced: true };
    }
    if (existed) throw new Error(`OneDrive did not offer to replace ${file.name}.`);

    const uploaded = await waitFor(() => findFileButton(file.name), 90000);
    if (!uploaded) throw new Error(`OneDrive did not confirm the upload of ${file.name}.`);
    return { replaced: false };
  }

  // The "Replace" action of the "a file with this name already exists" notice for this file.
  function findReplaceButton(name) {
    const fileName = normalizeText(name);
    return [...document.querySelectorAll('button, a, [role="button"]')].find((button) => {
      if (normalizeText(button.innerText || button.textContent || '') !== 'Replace') return false;
      for (let element = button.parentElement; element; element = element.parentElement) {
        const text = normalizeText(element.innerText || element.textContent || '');
        if (text.includes('already exists')) return text.includes(fileName);
      }
      return false;
    });
  }

  async function openFolderPath(path) {
    await openMyFiles();
    const folders = ['معايير المعلمين', ...path];
    for (let index = 0; index < folders.length; index += 1) {
      const folderName = folders[index];
      const parentName = index === 0 ? '' : folders[index - 1];
      if (isFolderOpened(folderName)) continue;

      let folderButton = await waitFor(() => findGridButton(folderName), 10000);
      if (!folderButton) {
        if (!parentName && !myFilesIsOpen()) {
          throw new Error('Stopped before creating a folder because OneDrive My files is not open.');
        }
        await createFolder(folderName);
        folderButton = await waitFor(() => findGridButton(folderName));
      }
      if (!folderButton) throw new Error(`OneDrive folder "${folderName}" could not be created.`);
      const opened = await openGridItem(folderButton, folderName);
      if (!opened) {
        throw new Error(`Could not open OneDrive folder "${folderName}". No further folders were created.`);
      }
    }
  }

  async function ensureFolders(parentPath, names) {
    await openFolderPath(parentPath);
    for (const name of names) {
      // A short wait lets the list load; creating an existing folder is handled by createFolder.
      if (await waitFor(() => findGridButton(name), 2000)) continue;
      await createFolder(name);
    }
  }

  async function openMyFiles() {
    if (myFilesIsOpen() || findGridButton('معايير المعلمين') || currentHeading() === 'معايير المعلمين') return;

    const myFilesLink = [...document.querySelectorAll('a')].find((link) => {
      try {
        const url = new URL(link.href);
        const label = normalizeText(link.innerText);
        return url.origin === location.origin &&
          url.pathname === '/my' &&
          (label === 'My files' || label === 'ملفاتي');
      } catch {
        return false;
      }
    });
    if (!myFilesLink) {
      throw new Error('Open the OneDrive My files page, then try again. No folder was created.');
    }

    myFilesLink.click();
    const opened = await waitFor(
      () => myFilesIsOpen() || findGridButton('معايير المعلمين') || currentHeading() === 'معايير المعلمين',
      15000,
    );
    if (!opened) throw new Error('Could not open OneDrive My files. No folder was created.');
  }

  function myFilesIsOpen() {
    const heading = currentHeading();
    return heading === 'My files' || heading === 'ملفاتي';
  }

  async function createFolder(name) {
    await clickExactButton('Create or upload');
    await clickExactMenuItem('Folder');
    const input = await waitFor(() => [...document.querySelectorAll('input[type="text"]')]
      .find((element) => {
        const label = normalizeText(element.getAttribute('aria-label') || '');
        const ph = normalizeText(element.placeholder || '');
        return label === 'Name' || ph === 'Name' || ph === 'Enter your folder name';
      }));
    if (!input) throw new Error(`OneDrive did not open the folder dialog for "${name}".`);

    input.focus();
    setInputValue(input, name);
    const outcome = await waitFor(() => {
      if (folderNameAlreadyExists()) return 'exists';
      const createButton = [...document.querySelectorAll('button')]
        .find((button) => buttonNames(button).includes('Create') && !button.disabled);
      return createButton ? 'ready' : null;
    }, 10000);
    if (outcome === 'exists') {
      await clickExactButton('Cancel');
      const closed = await waitFor(() => !folderNameAlreadyExists(), 10000);
      if (!closed) throw new Error(`Folder "${name}" already exists, and its create dialog stayed open.`);
      return;
    }
    if (outcome !== 'ready') throw new Error(`OneDrive could not create folder "${name}".`);

    const createButton = [...document.querySelectorAll('button')]
      .find((button) => buttonNames(button).includes('Create') && !button.disabled);
    createButton.click();
    const created = await waitFor(() => findGridButton(name), 30000);
    if (!created) throw new Error(`OneDrive did not confirm folder creation for "${name}".`);
  }

  function setInputValue(input, name) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(input, name);
    else input.value = name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function folderNameAlreadyExists() {
    const dialog = document.querySelector('[role="dialog"]');
    return !!dialog && /already exists/i.test(dialog.innerText || '');
  }

  async function clickExactButton(name) {
    const button = await waitFor(() => [...document.querySelectorAll('button')]
      .find((element) => buttonNames(element).includes(normalizeText(name))));
    if (!button) throw new Error(`OneDrive action "${name}" was not found.`);
    button.click();
  }

  async function clickExactMenuItem(name) {
    const item = await waitFor(() => [...document.querySelectorAll('[role="menuitem"]')]
      .find((element) =>
        normalizeText(element.innerText || element.textContent || '') === normalizeText(name)));
    if (!item) throw new Error(`OneDrive menu item "${name}" was not found.`);
    item.click();
  }

  function findGridButton(name) {
    const targetName = normalizeText(name);
    return gridButtons()
      .find((element) => labelsOf(element).some((label) => labelMatches(label, targetName)));
  }

  function gridButtons() {
    return [...document.querySelectorAll(
      '[role="row"] button, [role="row"] a, [role="rowheader"] [role="button"], [role="button"][data-id="heroField"], [role="gridcell"] button, [role="gridcell"] a, [data-automationid="FieldRenderer-name"]',
    )];
  }

  function labelsOf(element) {
    return [
      element.getAttribute('aria-label'),
      element.getAttribute('title'),
      element.innerText,
      element.textContent,
    ].filter((value) => typeof value === 'string' && value.length > 0);
  }

  function labelMatches(label, target) {
    const normalized = normalizeText(label);
    const candidates = [
      normalized,
      normalizeText(label.split(/\r?\n/)[0]),
      normalizeText(normalized.split(',')[0]),
    ];

    const swappedTarget = target.replace(/^(\d+(?:\.\d+)*)\s+(.+)$/, '$2 $1');

    return candidates.some((candidate) =>
      candidate === target ||
      candidate === swappedTarget ||
      candidate === `${target} folder` ||
      candidate === `folder ${target}` ||
      candidate === `${swappedTarget} folder` ||
      candidate === `folder ${swappedTarget}`);
  }

  function findFileButton(name) {
    return findGridButton(name);
  }

  function buttonNames(button) {
    return [
      button.getAttribute('aria-label'),
      button.getAttribute('title'),
      button.innerText,
      button.textContent,
    ]
      .filter((value) => typeof value === 'string' && value.length > 0)
      .map(normalizeText);
  }

  function currentHeading() {
    return normalizeText(document.querySelector('h1')?.innerText || '');
  }

  function normalizeText(value) {
    return value
      .normalize('NFC')
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function waitFor(getValue, timeoutMs = 20000) {
    return new Promise((resolve) => {
      const started = Date.now();
      const timer = window.setInterval(() => {
        const value = getValue();
        if (value) {
          window.clearInterval(timer);
          resolve(value);
        } else if (Date.now() - started >= timeoutMs) {
          window.clearInterval(timer);
          resolve(null);
        }
      }, 200);
    });
  }

  function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  async function openGridItem(element, folderName) {
    const row = element.closest('[role="row"]') || element.closest('[data-automationid="field-LinkFilename"]');
    const link = element.closest('a') || element.querySelector('a');

    element.click();
    if (await waitFor(() => isFolderOpened(folderName), 2000)) return true;

    if (link) {
      link.click();
      if (await waitFor(() => isFolderOpened(folderName), 2000)) return true;
    }

    if (row) {
      row.click();
      if (await waitFor(() => isFolderOpened(folderName), 2000)) return true;
      row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
    }

    element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
    return waitFor(() => isFolderOpened(folderName), 10000);
  }

  function isFolderOpened(folderName) {
    const target = normalizeText(folderName);
    const swappedTarget = target.replace(/^(\d+(?:\.\d+)*)\s+(.+)$/, '$2 $1');
    const heading = currentHeading();
    const breadcrumbText = [...document.querySelectorAll('[data-automationid="breadcrumb-crumb"]')]
      .map((el) => normalizeText(el.innerText || el.textContent || ''))
      .join(' ');

    return (
      heading === target ||
      heading === swappedTarget ||
      heading.includes(target) ||
      heading.includes(swappedTarget) ||
      breadcrumbText.includes(target) ||
      breadcrumbText.includes(swappedTarget)
    );
  }
})();