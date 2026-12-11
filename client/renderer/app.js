(() => {
  const api = window.desklink;

  // State
  let config = null;
  let ws = null;
  let myDeskId = null;
  let reconnectTimer = null;

  let role = null; // 'host' | 'viewer' | null
  let peerId = null;
  let peerAlias = '';
  let permissions = { control: true, clipboard: true, file: true };

  let pc = null;
  let controlChannel = null;
  let fileChannel = null;
  let localStream = null;
  let selectedSource = null;
  let pendingIncoming = null;
  let pendingTargetId = null;

  // File receive buffers
  const incomingFiles = new Map();

  // DOM
  const el = (id) => document.getElementById(id);
  const statusBadge = el('statusBadge');
  const statusText = el('statusText');
  const myDeskIdEl = el('myDeskId');
  const myAliasText = el('myAliasText');
  const copyIdBtn = el('copyIdBtn');
  const unattendedToggle = el('unattendedToggle');
  const unattendedPasswordRow = el('unattendedPasswordRow');
  const unattendedPasswordInput = el('unattendedPasswordInput');
  const saveUnattendedBtn = el('saveUnattendedBtn');

  const connectForm = el('connectForm');
  const remoteIdInput = el('remoteIdInput');
  const connectError = el('connectError');
  const recentDesksList = el('recentDesksList');

  const dashboardView = el('dashboardView');
  const viewerView = el('viewerView');
  const viewerPeerName = el('viewerPeerName');
  const viewerStats = el('viewerStats');
  const remoteVideo = el('remoteVideo');
  const videoStage = el('videoStage');
  const controlToggle = el('controlToggle');
  const disconnectBtn = el('disconnectBtn');
  const hostSessionBanner = el('hostSessionBanner');
  const hostPeerLabel = el('hostPeerLabel');
  const hostDisconnectBtn = el('hostDisconnectBtn');

  const incomingModal = el('incomingModal');
  const incomingPeerTitle = el('incomingPeerTitle');
  const monitorOptions = el('monitorOptions');
  const acceptBtn = el('acceptBtn');
  const rejectBtn = el('rejectBtn');

  const passwordModal = el('passwordModal');
  const connectPasswordInput = el('connectPasswordInput');
  const submitPassBtn = el('submitPassBtn');
  const askInteractiveBtn = el('askInteractiveBtn');
  const cancelPassBtn = el('cancelPassBtn');

  const settingsModal = el('settingsModal');
  const openSettingsBtn = el('openSettingsBtn');
  const closeSettingsBtn = el('closeSettingsBtn');
  const saveSettingsBtn = el('saveSettingsBtn');
  const settingsAliasInput = el('settingsAliasInput');
  const settingsServerInput = el('settingsServerInput');
  const settingsIceInput = el('settingsIceInput');

  const fileDrawer = el('fileDrawer');
  const toggleFilesBtn = el('toggleFilesBtn');
  const closeFilesBtn = el('closeFilesBtn');
  const pickFilesBtn = el('pickFilesBtn');
  const drawerDropZone = el('drawerDropZone');
  const dropOverlay = el('dropOverlay');
  const fileTransferList = el('fileTransferList');
  const syncClipboardBtn = el('syncClipboardBtn');
  const pullClipboardBtn = el('pullClipboardBtn');
  const fullscreenBtn = el('fullscreenBtn');
  const toastEl = el('toast');

  function formatId(id) {
    const digits = String(id || '').replace(/\D/g, '');
    if (digits.length !== 9) return digits || '--- --- ---';
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)}`;
  }

  function normalizeId(id) {
    return String(id || '').replace(/\D/g, '');
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(() => toastEl.classList.add('hidden'), 3000);
  }

  function showError(msg) {
    if (!msg) {
      connectError.classList.add('hidden');
      connectError.textContent = '';
    } else {
      connectError.textContent = msg;
      connectError.classList.remove('hidden');
    }
  }

  function setStatus(online, text) {
    statusBadge.classList.toggle('online', online);
    statusBadge.classList.toggle('offline', !online);
    statusText.textContent = text;
  }

  function renderRecentDesks() {
    const list = config.recentDesks || [];
    if (!list.length) {
      recentDesksList.innerHTML = '<div class="muted small">No recent connections yet.</div>';
      return;
    }
    recentDesksList.innerHTML = '';
    for (const item of list) {
      const card = document.createElement('div');
      card.className = 'recent-card';
      card.innerHTML = `
        <div class="recent-card-id">${formatId(item.id)}</div>
        <div class="muted small">${item.alias || 'Remote Desk'}</div>
      `;
      card.addEventListener('click', () => {
        remoteIdInput.value = formatId(item.id);
        startConnectFlow(item.id);
      });
      recentDesksList.appendChild(card);
    }
  }

  async function addRecentDesk(id, alias) {
    const clean = normalizeId(id);
    const list = (config.recentDesks || []).filter((x) => x.id !== clean);
    list.unshift({ id: clean, alias: alias || 'Remote Desk' });
    config = await api.saveConfig({ recentDesks: list.slice(0, 6) });
    renderRecentDesks();
  }

  function wsSend(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  function connectSignaling() {
    clearTimeout(reconnectTimer);
    if (ws) {
      try {
        ws.close();
      } catch {}
    }

    setStatus(false, 'Connecting...');
    ws = new WebSocket(config.signalingUrl);

    ws.onopen = () => {
      setStatus(true, 'Online');
      wsSend({
        type: 'register',
        deskId: config.deskId,
        alias: config.alias,
        unattendedEnabled: config.unattendedEnabled,
        unattendedHash: config.unattendedHash,
      });
    };

    ws.onmessage = async (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'registered') {
        myDeskId = msg.deskId;
        myDeskIdEl.textContent = formatId(myDeskId);
        if (config.deskId !== myDeskId) {
          config = await api.saveConfig({ deskId: myDeskId });
        }
        return;
      }

      if (msg.type === 'connect-error') {
        showError(msg.message);
        return;
      }

      if (msg.type === 'connect-rejected') {
        showError(msg.reason || 'Connection declined.');
        return;
      }

      if (msg.type === 'incoming-request') {
        if (role) {
          wsSend({
            type: 'connect-response',
            targetId: msg.fromId,
            accepted: false,
            reason: 'Remote desk is already in another session.',
          });
          return;
        }
        pendingIncoming = msg;
        incomingPeerTitle.textContent = `${msg.fromAlias || 'Desk'} (${formatId(msg.fromId)})`;
        await loadMonitorOptions();
        incomingModal.classList.remove('hidden');
        api.notifyIncoming();
        return;
      }

      if (msg.type === 'session-started-unattended') {
        permissions = msg.permissions || { control: true, clipboard: true, file: true };
        const sources = await api.getSources();
        selectedSource = sources[0];
        await startHostSession(msg.fromId, msg.fromAlias);
        return;
      }

      if (msg.type === 'connect-accepted') {
        showError('');
        permissions = msg.permissions || { control: true, clipboard: true, file: true };
        await startViewerSession(msg.fromId, msg.fromAlias);
        return;
      }

      if (msg.type === 'signal') {
        await handleSignal(msg.fromId, msg.payload);
        return;
      }

      if (msg.type === 'peer-disconnected') {
        showToast('Remote peer disconnected.');
        cleanupSession();
      }
    };

    ws.onclose = () => {
      setStatus(false, 'Disconnected');
      reconnectTimer = setTimeout(connectSignaling, 3000);
    };

    ws.onerror = () => {
      setStatus(false, 'Server Unreachable');
    };
  }

  async function loadMonitorOptions() {
    const sources = await api.getSources();
    monitorOptions.innerHTML = '';
    selectedSource = sources[0] || null;

    sources.forEach((src, index) => {
      const card = document.createElement('div');
      card.className = `monitor-option ${index === 0 ? 'selected' : ''}`;
      card.innerHTML = `<img src="${src.thumbnail}" /><div>${src.name}</div>`;
      card.addEventListener('click', () => {
        document.querySelectorAll('.monitor-option').forEach((n) => n.classList.remove('selected'));
        card.classList.add('selected');
        selectedSource = src;
      });
      monitorOptions.appendChild(card);
    });
  }

  function createPeerConnection(targetId) {
    const connection = new RTCPeerConnection({
      iceServers: config.iceServers || [{ urls: 'stun:stun.l.google.com:19302' }],
    });

    connection.onicecandidate = (e) => {
      if (e.candidate) {
        wsSend({
          type: 'signal',
          targetId,
          payload: { kind: 'ice-candidate', candidate: e.candidate },
        });
      }
    };

    connection.onconnectionstatechange = () => {
      if (['failed', 'disconnected', 'closed'].includes(connection.connectionState)) {
        if (role) {
          showToast('Connection lost.');
          cleanupSession();
        }
      }
    };

    return connection;
  }

  // HOST SESSION
  async function startHostSession(callerId, callerAlias) {
    role = 'host';
    peerId = callerId;
    peerAlias = callerAlias || 'Remote Peer';

    hostPeerLabel.textContent = `${peerAlias} (${formatId(peerId)})`;
    hostSessionBanner.classList.remove('hidden');

    if (!selectedSource) {
      const sources = await api.getSources();
      selectedSource = sources[0];
    }

    api.setActiveDisplay(selectedSource.bounds);

    localStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: selectedSource.id,
          maxWidth: 1920,
          maxHeight: 1080,
          maxFrameRate: 30,
        },
      },
    });

    pc = createPeerConnection(peerId);
    for (const track of localStream.getTracks()) {
      pc.addTrack(track, localStream);
    }

    pc.ondatachannel = (event) => {
      const ch = event.channel;
      if (ch.label === 'control') {
        controlChannel = ch;
        setupHostControlChannel(ch);
      } else if (ch.label === 'file') {
        fileChannel = ch;
        setupFileChannel(ch);
      }
    };
  }

  function setupHostControlChannel(ch) {
    ch.onmessage = async (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'input' && permissions.control) {
        api.injectInput(msg.event);
      } else if (msg.type === 'clipboard-set' && permissions.clipboard) {
        await api.writeClipboard(msg.text);
        showToast('Clipboard updated from remote');
      } else if (msg.type === 'clipboard-get' && permissions.clipboard) {
        const text = await api.readClipboard();
        if (ch.readyState === 'open') {
          ch.send(JSON.stringify({ type: 'clipboard-value', text }));
        }
      }
    };
  }

  // VIEWER SESSION
  async function startViewerSession(targetId, targetAlias) {
    role = 'viewer';
    peerId = targetId;
    peerAlias = targetAlias || 'Remote Desk';
    await addRecentDesk(targetId, peerAlias);

    dashboardView.classList.add('hidden');
    viewerView.classList.remove('hidden');
    viewerPeerName.textContent = `${peerAlias} (${formatId(peerId)})`;
    controlToggle.checked = permissions.control;
    controlToggle.disabled = !permissions.control;

    pc = createPeerConnection(peerId);

    pc.ontrack = (event) => {
      remoteVideo.srcObject = event.streams[0];
    };

    controlChannel = pc.createDataChannel('control', { ordered: true });
    controlChannel.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'clipboard-value') {
          await api.writeClipboard(msg.text);
          showToast('Remote clipboard copied locally');
        }
      } catch {}
    };

    fileChannel = pc.createDataChannel('file', { ordered: true });
    setupFileChannel(fileChannel);

    const offer = await pc.createOffer({ offerToReceiveVideo: true });
    await pc.setLocalDescription(offer);

    wsSend({
      type: 'signal',
      targetId: peerId,
      payload: { kind: 'offer', sdp: offer },
    });
  }

  async function handleSignal(fromId, payload) {
    if (!pc && role === 'host') return;
    if (!pc) return;

    if (payload.kind === 'offer') {
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      wsSend({
        type: 'signal',
        targetId: fromId,
        payload: { kind: 'answer', sdp: answer },
      });
    } else if (payload.kind === 'answer') {
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
    } else if (payload.kind === 'ice-candidate') {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {}
    }
  }

  function cleanupSession() {
    if (peerId) {
      wsSend({ type: 'disconnect-session', targetId: peerId });
    }
    if (localStream) {
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    if (controlChannel) {
      try { controlChannel.close(); } catch {}
      controlChannel = null;
    }
    if (fileChannel) {
      try { fileChannel.close(); } catch {}
      fileChannel = null;
    }
    if (pc) {
      try { pc.close(); } catch {}
      pc = null;
    }
    remoteVideo.srcObject = null;
    role = null;
    peerId = null;
    peerAlias = '';
    hostSessionBanner.classList.add('hidden');
    viewerView.classList.add('hidden');
    dashboardView.classList.remove('hidden');
    fileDrawer.classList.add('hidden');
  }

  // Input capture on remote video
  function getNormalizedVideoCoords(e) {
    const rect = remoteVideo.getBoundingClientRect();
    const vw = remoteVideo.videoWidth || rect.width;
    const vh = remoteVideo.videoHeight || rect.height;

    const videoAspect = vw / vh;
    const boxAspect = rect.width / rect.height;

    let renderW = rect.width;
    let renderH = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    if (boxAspect > videoAspect) {
      renderW = rect.height * videoAspect;
      offsetX = (rect.width - renderW) / 2;
    } else {
      renderH = rect.width / videoAspect;
      offsetY = (rect.height - renderH) / 2;
    }

    const x = (e.clientX - rect.left - offsetX) / renderW;
    const y = (e.clientY - rect.top - offsetY) / renderH;
    return {
      x: Math.max(0, Math.min(1, x)),
      y: Math.max(0, Math.min(1, y)),
    };
  }

  function sendRemoteInput(event) {
    if (role !== 'viewer' || !permissions.control || !controlToggle.checked) return;
    if (!controlChannel || controlChannel.readyState !== 'open') return;
    controlChannel.send(JSON.stringify({ type: 'input', event }));
  }

  let lastMoveSent = 0;
  remoteVideo.addEventListener('mousemove', (e) => {
    const now = performance.now();
    if (now - lastMoveSent < 16) return; // ~60Hz cap
    lastMoveSent = now;
    const pos = getNormalizedVideoCoords(e);
    sendRemoteInput({ kind: 'mousemove', x: pos.x, y: pos.y });
  });

  remoteVideo.addEventListener('mousedown', (e) => {
    e.preventDefault();
    videoStage.focus();
    const pos = getNormalizedVideoCoords(e);
    sendRemoteInput({ kind: 'mousedown', button: e.button, x: pos.x, y: pos.y });
  });

  remoteVideo.addEventListener('mouseup', (e) => {
    e.preventDefault();
    const pos = getNormalizedVideoCoords(e);
    sendRemoteInput({ kind: 'mouseup', button: e.button, x: pos.x, y: pos.y });
  });

  remoteVideo.addEventListener('contextmenu', (e) => e.preventDefault());

  remoteVideo.addEventListener('wheel', (e) => {
    e.preventDefault();
    sendRemoteInput({ kind: 'wheel', deltaY: e.deltaY });
  }, { passive: false });

  videoStage.addEventListener('keydown', (e) => {
    if (role !== 'viewer') return;
    e.preventDefault();
    sendRemoteInput({ kind: 'keydown', code: e.code });
  });

  videoStage.addEventListener('keyup', (e) => {
    if (role !== 'viewer') return;
    e.preventDefault();
    sendRemoteInput({ kind: 'keyup', code: e.code });
  });

  // File Transfer via DataChannel
  function createTransferCard(id, name, direction, size) {
    const item = document.createElement('div');
    item.className = 'transfer-item';
    item.id = `xfer-${id}`;
    item.innerHTML = `
      <div><strong>${direction === 'send' ? '↑' : '↓'} ${name}</strong></div>
      <div class="muted small" id="xfer-status-${id}">0% (${(size / 1024).toFixed(1)} KB)</div>
      <div class="progress-bar"><div class="progress-fill" id="xfer-bar-${id}"></div></div>
    `;
    fileTransferList.prepend(item);
  }

  function updateTransferProgress(id, pct, label) {
    const bar = document.getElementById(`xfer-bar-${id}`);
    const status = document.getElementById(`xfer-status-${id}`);
    if (bar) bar.style.width = `${pct}%`;
    if (status && label) status.textContent = label;
  }

  function setupFileChannel(ch) {
    ch.binaryType = 'arraybuffer';
    ch.onmessage = async (event) => {
      if (typeof event.data === 'string') {
        const meta = JSON.parse(event.data);
        if (meta.type === 'file-start') {
          if (!permissions.file && role === 'host') return;
          incomingFiles.set(meta.id, {
            name: meta.name,
            size: meta.size,
            received: 0,
            chunks: [],
          });
          createTransferCard(meta.id, meta.name, 'recv', meta.size);
        } else if (meta.type === 'file-end') {
          const entry = incomingFiles.get(meta.id);
          if (!entry) return;
          incomingFiles.delete(meta.id);
          const savedPath = await api.saveReceivedFile({
            name: entry.name,
            chunks: entry.chunks,
          });
          updateTransferProgress(meta.id, 100, `Saved to Downloads`);
          showToast(`Received ${entry.name}`);
          const card = document.getElementById(`xfer-${meta.id}`);
          if (card) {
            const btn = document.createElement('button');
            btn.className = 'btn btn-ghost btn-sm';
            btn.textContent = 'Show in Folder';
            btn.onclick = () => api.showInFolder(savedPath);
            card.appendChild(btn);
          }
        }
      } else {
        // Binary chunk: first 4 bytes = uint32 fileId? Or simpler: single active stream with current fileId
        const activeId = Array.from(incomingFiles.keys()).pop();
        if (!activeId) return;
        const entry = incomingFiles.get(activeId);
        entry.chunks.push(new Uint8Array(event.data));
        entry.received += event.data.byteLength;
        const pct = Math.min(100, Math.round((entry.received / Math.max(1, entry.size)) * 100));
        updateTransferProgress(activeId, pct, `${pct}%`);
      }
    };
  }

  async function sendBrowserFiles(fileList) {
    if (!fileChannel || fileChannel.readyState !== 'open') {
      showToast('File channel not ready.');
      return;
    }
    const CHUNK_SIZE = 32 * 1024;
    for (const file of fileList) {
      const id = Math.random().toString(36).slice(2, 10);
      createTransferCard(id, file.name, 'send', file.size);
      fileChannel.send(JSON.stringify({ type: 'file-start', id, name: file.name, size: file.size }));

      let offset = 0;
      while (offset < file.size) {
        const slice = file.slice(offset, offset + CHUNK_SIZE);
        const buf = await slice.arrayBuffer();
        while (fileChannel.bufferedAmount > 4 * 1024 * 1024) {
          await new Promise((r) => setTimeout(r, 20));
        }
        fileChannel.send(buf);
        offset += buf.byteLength;
        const pct = Math.min(100, Math.round((offset / Math.max(1, file.size)) * 100));
        updateTransferProgress(id, pct, `${pct}%`);
      }
      fileChannel.send(JSON.stringify({ type: 'file-end', id }));
      updateTransferProgress(id, 100, 'Sent');
    }
  }

  async function sendNativePickedFiles(files) {
    if (!fileChannel || fileChannel.readyState !== 'open') return;
    const CHUNK_SIZE = 32 * 1024;
    for (const f of files) {
      const id = Math.random().toString(36).slice(2, 10);
      createTransferCard(id, f.name, 'send', f.size);
      fileChannel.send(JSON.stringify({ type: 'file-start', id, name: f.name, size: f.size }));

      let offset = 0;
      while (offset < f.size) {
        const chunk = await api.readFileChunk({ filePath: f.path, offset, length: CHUNK_SIZE });
        while (fileChannel.bufferedAmount > 4 * 1024 * 1024) {
          await new Promise((r) => setTimeout(r, 20));
        }
        fileChannel.send(chunk);
        offset += chunk.byteLength;
        const pct = Math.min(100, Math.round((offset / Math.max(1, f.size)) * 100));
        updateTransferProgress(id, pct, `${pct}%`);
      }
      fileChannel.send(JSON.stringify({ type: 'file-end', id }));
      updateTransferProgress(id, 100, 'Sent');
    }
  }

  // Drag & Drop on Viewer & Drawer
  viewerView.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropOverlay.classList.remove('hidden');
  });
  viewerView.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) dropOverlay.classList.add('hidden');
  });
  viewerView.addEventListener('drop', (e) => {
    e.preventDefault();
    dropOverlay.classList.add('hidden');
    if (e.dataTransfer?.files?.length) {
      fileDrawer.classList.remove('hidden');
      sendBrowserFiles(e.dataTransfer.files);
    }
  });

  drawerDropZone.addEventListener('dragover', (e) => e.preventDefault());
  drawerDropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer?.files?.length) {
      sendBrowserFiles(e.dataTransfer.files);
    }
  });

  // UI Event Handlers
  copyIdBtn.addEventListener('click', async () => {
    if (!myDeskId) return;
    await api.writeClipboard(myDeskId);
    showToast('Desk ID copied to clipboard');
  });

  unattendedToggle.addEventListener('change', async () => {
    const enabled = unattendedToggle.checked;
    unattendedPasswordRow.classList.toggle('hidden', !enabled);
    config = await api.saveConfig({ unattendedEnabled: enabled });
    wsSend({
      type: 'update-settings',
      unattendedEnabled: enabled,
      unattendedHash: config.unattendedHash,
    });
  });

  saveUnattendedBtn.addEventListener('click', async () => {
    const pw = unattendedPasswordInput.value;
    if (!pw || pw.length < 4) {
      showToast('Password must be at least 4 characters');
      return;
    }
    const hash = await api.hashPassword(pw);
    config = await api.saveConfig({ unattendedEnabled: true, unattendedHash: hash });
    unattendedPasswordInput.value = '';
    wsSend({
      type: 'update-settings',
      unattendedEnabled: true,
      unattendedHash: hash,
    });
    showToast('Unattended password saved');
  });

  function startConnectFlow(rawId) {
    const targetId = normalizeId(rawId);
    if (targetId.length !== 9) {
      showError('Please enter a valid 9-digit Desk ID.');
      return;
    }
    showError('');
    pendingTargetId = targetId;
    passwordModal.classList.remove('hidden');
    connectPasswordInput.value = '';
    connectPasswordInput.focus();
  }

  connectForm.addEventListener('submit', (e) => {
    e.preventDefault();
    startConnectFlow(remoteIdInput.value);
  });

  submitPassBtn.addEventListener('click', async () => {
    const pw = connectPasswordInput.value;
    passwordModal.classList.add('hidden');
    const passwordHash = pw ? await api.hashPassword(pw) : null;
    wsSend({ type: 'connect-request', targetId: pendingTargetId, passwordHash });
    showToast('Connecting...');
  });

  askInteractiveBtn.addEventListener('click', () => {
    passwordModal.classList.add('hidden');
    wsSend({ type: 'connect-request', targetId: pendingTargetId });
    showToast('Waiting for remote user to accept...');
  });

  cancelPassBtn.addEventListener('click', () => {
    passwordModal.classList.add('hidden');
  });

  acceptBtn.addEventListener('click', async () => {
    if (!pendingIncoming) return;
    const req = pendingIncoming;
    pendingIncoming = null;
    incomingModal.classList.add('hidden');

    permissions = {
      control: el('permControl').checked,
      clipboard: el('permClipboard').checked,
      file: el('permFile').checked,
    };

    wsSend({
      type: 'connect-response',
      targetId: req.fromId,
      accepted: true,
      permissions,
    });

    await startHostSession(req.fromId, req.fromAlias);
  });

  rejectBtn.addEventListener('click', () => {
    if (!pendingIncoming) return;
    const req = pendingIncoming;
    pendingIncoming = null;
    incomingModal.classList.add('hidden');
    wsSend({
      type: 'connect-response',
      targetId: req.fromId,
      accepted: false,
      reason: 'Declined by remote user.',
    });
  });

  disconnectBtn.addEventListener('click', cleanupSession);
  hostDisconnectBtn.addEventListener('click', cleanupSession);

  toggleFilesBtn.addEventListener('click', () => fileDrawer.classList.toggle('hidden'));
  closeFilesBtn.addEventListener('click', () => fileDrawer.classList.add('hidden'));
  pickFilesBtn.addEventListener('click', async () => {
    const files = await api.pickFiles();
    if (files.length) await sendNativePickedFiles(files);
  });

  syncClipboardBtn.addEventListener('click', async () => {
    if (!controlChannel || controlChannel.readyState !== 'open') return;
    const text = await api.readClipboard();
    controlChannel.send(JSON.stringify({ type: 'clipboard-set', text }));
    showToast('Clipboard sent to remote');
  });

  pullClipboardBtn.addEventListener('click', () => {
    if (!controlChannel || controlChannel.readyState !== 'open') return;
    controlChannel.send(JSON.stringify({ type: 'clipboard-get' }));
  });

  fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      viewerView.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  });

  openSettingsBtn.addEventListener('click', () => {
    settingsAliasInput.value = config.alias || '';
    settingsServerInput.value = config.signalingUrl || 'wss://desklink-signaling-cfmc.onrender.com';
    settingsIceInput.value = JSON.stringify(config.iceServers || []);
    settingsModal.classList.remove('hidden');
  });

  closeSettingsBtn.addEventListener('click', () => settingsModal.classList.add('hidden'));

  saveSettingsBtn.addEventListener('click', async () => {
    let iceServers = config.iceServers;
    try {
      iceServers = JSON.parse(settingsIceInput.value);
    } catch {
      showToast('Invalid ICE Servers JSON');
      return;
    }

    config = await api.saveConfig({
      alias: settingsAliasInput.value.trim() || 'Windows PC',
      signalingUrl: settingsServerInput.value.trim() || 'wss://desklink-signaling-cfmc.onrender.com',
      iceServers,
    });
    myAliasText.textContent = config.alias;
    settingsModal.classList.add('hidden');
    connectSignaling();
    showToast('Settings saved');
  });

  // Periodic WebRTC stats
  setInterval(async () => {
    if (role !== 'viewer' || !pc) return;
    try {
      const stats = await pc.getStats();
      stats.forEach((report) => {
        if (report.type === 'inbound-rtp' && report.kind === 'video') {
          const fps = report.framesPerSecond ? `${Math.round(report.framesPerSecond)} FPS` : '';
          const res = report.frameWidth ? `${report.frameWidth}x${report.frameHeight}` : '';
          viewerStats.textContent = [res, fps].filter(Boolean).join(' • ');
        }
      });
    } catch {}
  }, 1500);

  // Init
  async function init() {
    config = await api.getConfig();
    myAliasText.textContent = config.alias;
    unattendedToggle.checked = Boolean(config.unattendedEnabled);
    unattendedPasswordRow.classList.toggle('hidden', !config.unattendedEnabled);
    renderRecentDesks();
    connectSignaling();
  }

  init();
})();
