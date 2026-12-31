(() => {
  if (globalThis.__qrtaAppBridgeInstalled) return;
  globalThis.__qrtaAppBridgeInstalled = true;

  const appSource = 'lujproj-angular';
  const bridgeSource = 'qrta-extension-bridge';
  const activeAssignmentPorts = new Map();

  function isExtensionContextValid() {
    try {
      return Boolean(globalThis.chrome?.runtime?.id);
    } catch {
      return false;
    }
  }

  function postBridgeMessage(payload) {
    try {
      window.postMessage(
        {
          source: bridgeSource,
          ...payload,
        },
        window.location.origin,
      );
    } catch {
      // Ignore postMessage failures if the window is tearing down.
    }
  }

  window.addEventListener('message', (event) => {
    const message = event.data;
    const isAssignmentImport = message?.type === 'QRTA_ASSIGNMENT_IMPORT_START';
    const isPlanUpload = message?.type === 'QRTA_ASSIGNMENT_UPLOAD_START' && Array.isArray(message.upload?.files);
    const isAssignmentCancel = message?.type === 'QRTA_ASSIGNMENT_IMPORT_CANCEL';
    const isAssessmentUpload =
      message?.type === 'QRTA_ASSESSMENT_UPLOAD_START' &&
      typeof message.fileName === 'string' &&
      message.fileName.toLowerCase().endsWith('.docx') &&
      typeof message.base64 === 'string' &&
      message.base64.length <= 20_971_520;

    if (
      event.source !== window ||
      event.origin !== window.location.origin ||
      message?.source !== appSource ||
      typeof message.requestId !== 'string' ||
      (!isAssignmentImport && !isPlanUpload && !isAssignmentCancel && !isAssessmentUpload)
    ) {
      return;
    }

    if (!isExtensionContextValid()) {
      if (isAssignmentCancel) {
        activeAssignmentPorts.delete(message.requestId);
      }
      postBridgeMessage({
        type: 'failed',
        requestId: message.requestId,
        error: 'The QRTA browser extension context was reloaded. Refresh the page and try again.',
      });
      return;
    }

    if (isAssignmentCancel) {
      const activePort = activeAssignmentPorts.get(message.requestId);
      if (!activePort) {
        postBridgeMessage({
          type: 'failed',
          requestId: message.requestId,
          error: 'QRTA assignment import is no longer active.',
        });
        return;
      }

      try {
        activePort.postMessage({ type: 'cancel', requestId: message.requestId });
      } catch {
        activeAssignmentPorts.delete(message.requestId);
        postBridgeMessage({
          type: 'failed',
          requestId: message.requestId,
          error: 'The QRTA browser extension context was reloaded. Refresh the page and try again.',
        });
      }
      return;
    }

    let port;
    try {
      port = chrome.runtime.connect({
        name: isAssessmentUpload ? 'qrta-assessment-upload' : 'qrta-assignment-import',
      });
    } catch {
      postBridgeMessage({
        type: 'failed',
        requestId: message.requestId,
        error: 'The QRTA browser extension context was reloaded. Refresh the page and try again.',
      });
      return;
    }

    if (!isAssessmentUpload) {
      activeAssignmentPorts.set(message.requestId, port);
    }

    const collected = [];
    port.onMessage.addListener((response) => {
      if (response?.requestId !== message.requestId) return;
      if (response.type === 'file') {
        collected.push(response.file);
        return;
      }

      postBridgeMessage({
        ...(response.type === 'plan' ? { plan: { ...response.plan, files: collected } } : {}),
        ...(response.drive ? { drive: response.drive } : {}),
        type: response.type,
        requestId: response.requestId,
        ...(typeof response.error === 'string' ? { error: response.error } : {}),
        ...(response.type === 'progress'
          ? {
              stage: response.stage,
              completed: response.completed,
              total: response.total,
              overallCompleted: response.overallCompleted,
              overallTotal: response.overallTotal,
            }
          : {}),
      });

      if (
        response.type === 'complete' ||
        response.type === 'plan' ||
        response.type === 'failed' ||
        response.type === 'cancelled'
      ) {
        if (activeAssignmentPorts.get(message.requestId) === port) {
          activeAssignmentPorts.delete(message.requestId);
        }
        try {
          port.disconnect();
        } catch {
          // Ignore already disconnected ports.
        }
      }
    });

    port.onDisconnect.addListener(() => {
      if (activeAssignmentPorts.get(message.requestId) === port) {
        activeAssignmentPorts.delete(message.requestId);
      }
    });

    try {
      // Each content is sent once and by itself: a single message may not exceed 64 MB.
      const contents = isPlanUpload ? [...new Set(message.upload.files.map((file) => file.base64))] : [];
      for (const base64 of contents) port.postMessage({ type: 'content', base64 });
      const contentIndex = new Map(contents.map((base64, index) => [base64, index]));
      port.postMessage({
        type: 'start',
        requestId: message.requestId,
        ...(isAssessmentUpload
          ? { file: { name: message.fileName, base64: message.base64, path: message.path, fast: message.fast } }
          : {}),
        ...(isPlanUpload
          ? {
              upload: {
                ...message.upload,
                files: message.upload.files.map(({ base64, ...file }) => ({ ...file, content: contentIndex.get(base64) })),
              },
            }
          : {}),
      });
    } catch {
      if (activeAssignmentPorts.get(message.requestId) === port) {
        activeAssignmentPorts.delete(message.requestId);
      }
      postBridgeMessage({
        type: 'failed',
        requestId: message.requestId,
        error: 'The QRTA browser extension context was reloaded. Refresh the page and try again.',
      });
    }
  });
})();