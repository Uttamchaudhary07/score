const $ = id => document.getElementById(id);
const watch = location.pathname === '/watch';
const prefix = watch ? 'viewer' : 'host';
const hostedPage = location.protocol === 'https:';
const previewLabel = hostedPage ? 'Cloud preview' : 'Wi-Fi preview';
const params = new URLSearchParams(location.hash.slice(1));
const invite = params.get('invite');
let auth = params.get('host') || sessionStorage.getItem('screenside-' + prefix) || '';
if (!watch && params.get('host')) sessionStorage.setItem('screenside-host', auth);
if (!watch) history.replaceState(null, '', location.pathname);

$(prefix).hidden = false;
$('role').textContent = watch ? 'Viewer' : 'Mac host';

function setStatus(id, message, live = false) {
  $(id).textContent = message;
  $(id).dataset.live = String(live);
}

async function api(path, data = {}, { keepalive = false } = {}) {
  const response = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth },
    body: JSON.stringify(data),
    keepalive,
    signal: keepalive ? undefined : AbortSignal.timeout(70_000),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function waitForIce(peer) {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(finish, 5000);
    function finish() {
      clearTimeout(timer);
      peer.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    function check() {
      if (peer.iceGatheringState === 'complete' || peer.signalingState === 'closed') finish();
    }
    peer.addEventListener('icegatheringstatechange', check);
  });
}

function screenJpeg(video) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

function startHost() {
  let stream;
  let peer;
  let frameSource;
  let connectionId;
  let timer;

  async function stop(message = 'Sharing stopped', notify = true) {
    clearTimeout(timer);
    peer?.close();
    peer = undefined;
    if (frameSource) frameSource.srcObject = null;
    frameSource = undefined;
    connectionId = undefined;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    $('stop').disabled = true;
    $('start').disabled = true;
    $('pairing').hidden = true;
    $('approve').hidden = true;
    setStatus('host-status', message);
    try {
      if (notify) await api('host/stop', {}, { keepalive: true });
    } catch {
      setStatus('host-status', 'Capture stopped. The connection was closed.');
    } finally {
      $('start').disabled = !auth;
    }
  }

  async function update() {
    const activeStream = stream;
    if (!activeStream) return;
    try {
      const state = await api('host/status');
      if (stream !== activeStream) return;
      const preview = state.approved && state.offer?.mode === 'frames';
      const linked = preview ? Boolean(frameSource?.videoWidth) : peer?.connectionState === 'connected';
      $('approve').hidden = !state.device || state.approved;
      if (state.device && !state.approved) $('approve').textContent = 'Approve ' + state.device;
      setStatus('host-status', linked ? (preview ? previewLabel + ' · ' : 'Live · ') + state.device :
        state.approved ? 'Sharing active · connecting to ' + state.device :
        state.device ? 'Sharing active · approval requested' : 'Sharing active · waiting for phone', true);

      if (state.approved && state.offer?.id && state.offer.id !== connectionId) {
        peer?.close();
        peer = undefined;
        if (frameSource) frameSource.srcObject = null;
        frameSource = undefined;
        connectionId = state.offer.id;
        if (preview) {
          frameSource = document.createElement('video');
          frameSource.muted = true;
          frameSource.playsInline = true;
          frameSource.srcObject = activeStream;
          await frameSource.play();
        } else {
          const next = new RTCPeerConnection({ iceServers: [] });
          peer = next;
          for (const track of activeStream.getTracks()) next.addTrack(track, activeStream);
          await next.setLocalDescription(await next.createOffer());
          await waitForIce(next);
          if (peer === next && stream === activeStream) {
            await api('host/offer', { id: state.offer.id, sdp: next.localDescription.sdp });
          }
        }
      }
      if (preview && frameSource?.videoWidth && stream === activeStream) {
        await api('host/frame', { id: connectionId, frame: screenJpeg(frameSource) });
      }
      if (peer && !peer.remoteDescription && state.answer?.id === connectionId && state.answer) {
        await peer.setRemoteDescription({ type: 'answer', sdp: state.answer.sdp });
      }
    } catch (error) {
      if (stream !== activeStream) return;
      if (error.status === 410) {
        await stop(error.message, false);
        return;
      }
      if (error.status !== 409) {
        setStatus('host-status', 'Sharing active · ' + error.message, true);
        if (!peer?.remoteDescription) connectionId = undefined;
      }
    } finally {
      if (stream === activeStream) timer = setTimeout(update, frameSource ? 225 : 500);
    }
  }

  $('start').addEventListener('click', async () => {
    $('start').disabled = true;
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Open the Mac link in Chrome or Edge.');
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 24, max: 30 } },
        audio: false,
      });
      const activeStream = stream;
      const { urls } = await api('host/start');
      if (activeStream.getVideoTracks()[0].readyState === 'ended') {
        await stop();
        return;
      }
      activeStream.getVideoTracks()[0].addEventListener('ended', () => { void stop(); }, { once: true });
      $('links').replaceChildren();
      for (const url of urls) {
        const input = document.createElement('input');
        input.readOnly = true;
        input.value = url;
        input.setAttribute('aria-label', 'Phone pairing link for ' + new URL(url).hostname);
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'secondary compact';
        copy.textContent = 'Copy pairing link';
        copy.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(url);
            copy.textContent = 'Copied';
          } catch {
            input.focus();
            input.select();
          }
        });
        $('links').append(input, copy);
      }
      if (!urls.length) $('links').textContent = 'Connect the Mac to Wi-Fi, then stop and restart sharing.';
      $('pairing').hidden = false;
      $('stop').disabled = false;
      void update();
    } catch (error) {
      await stop(error.name === 'NotAllowedError' ? 'Sharing permission was declined. Select Start sharing to try again.' : error.message, Boolean(stream));
    }
  });

  $('stop').addEventListener('click', () => { void stop(); });
  $('approve').addEventListener('click', async () => {
    $('approve').disabled = true;
    try {
      await api('host/approve');
      $('approve').hidden = true;
    } catch (error) {
      setStatus('host-status', error.message);
    } finally {
      $('approve').disabled = false;
    }
  });
  window.addEventListener('pagehide', () => {
    if (stream) void stop();
  });

  if (hostedPage) {
    $('host-intro').textContent = 'Choose a window or display and approve your phone. Live preview frames pass through this server over HTTPS.';
    const checkKey = async () => {
      $('start').disabled = true;
      $('unlock').disabled = true;
      try {
        await api('host/check');
        sessionStorage.setItem('screenside-host', auth);
        $('host-key').value = '';
        $('host-login').hidden = true;
        $('start').disabled = false;
        setStatus('host-status', 'Ready to share');
      } catch (error) {
        auth = '';
        sessionStorage.removeItem('screenside-host');
        $('host-login').hidden = false;
        setStatus('host-status', error.message);
      } finally {
        $('unlock').disabled = false;
      }
    };
    $('host-login').addEventListener('submit', event => {
      event.preventDefault();
      auth = $('host-key').value.trim();
      void checkKey();
    });
    if (auth) void checkKey();
    else {
      $('start').disabled = true;
      $('host-login').hidden = false;
      setStatus('host-status', 'Enter your deployment host key to start sharing.');
    }
    return;
  }

  if (!auth) {
    $('start').disabled = true;
    setStatus('host-status', 'Open the full Mac link printed in Terminal.');
  }
}

function startViewer() {
  const video = $('video');
  const preview = $('live-preview');
  let peer;
  let attempt;
  let timer;
  let approved = false;
  let ai = false;
  let sending = false;
  let pinned;
  let postedAnswer;
  let previewFrame;
  let mode = 'rtc';

  function activeVideo() {
    return Boolean(previewFrame) || peer?.connectionState === 'connected' && video.readyState >= 2 &&
      video.videoWidth > 0 && !video.paused;
  }

  function updateChatControls() {
    $('current').disabled = !ai || !activeVideo() || sending;
    const enabled = approved && ai && !sending && (Boolean(pinned) || activeVideo());
    $('send').disabled = !enabled;
    $('question').disabled = !enabled;
  }

  function disconnect() {
    peer?.close();
    peer = undefined;
    attempt = undefined;
    postedAnswer = undefined;
    previewFrame = undefined;
    preview.hidden = true;
    preview.removeAttribute('src');
    video.hidden = false;
    video.srcObject = null;
    $('play').hidden = true;
    updateChatControls();
  }

  async function connect(nextMode = mode) {
    disconnect();
    mode = nextMode;
    $('reconnect').hidden = true;
    $('compatibility').hidden = true;
    setStatus('viewer-status', 'Connecting to the Mac…');
    const { id } = await api('view/connect', { mode });
    attempt = { id, deadline: Date.now() + 24_000, version: 0 };
  }

  function videoStatus() {
    if (activeVideo()) setStatus('viewer-status', 'Live', true);
    updateChatControls();
  }

  async function play() {
    try {
      await video.play();
      $('play').hidden = true;
    } catch {
      $('play').hidden = false;
      setStatus('viewer-status', 'Connected · tap Play live screen');
    }
  }

  async function update() {
    try {
      const state = await api('view/status');
      if (!state.approved) {
        setStatus('viewer-status', 'Waiting for approval on the Mac');
        return;
      }
      if (!approved) {
        approved = true;
        ai = state.ai;
        setStatus('chat-status', ai ? 'Questions send the selected frame to OpenAI.' :
          'Configure an OpenAI API key on the server to enable chat.');
        await connect(state.hosted ? 'frames' : mode);
        return;
      }
      if (!attempt) return;
      if (mode === 'frames') {
        const request = attempt;
        const data = await api('view/frame', { id: request.id, version: request.version });
        if (attempt !== request) return;
        if (data.frame) {
          preview.src = data.frame;
          await preview.decode();
          if (attempt !== request) return;
          previewFrame = data.frame;
          request.version = data.version;
          request.deadline = Date.now() + 10_000;
          preview.hidden = false;
          video.hidden = true;
          setStatus('viewer-status', 'Live · ' + previewLabel, true);
          updateChatControls();
        } else if (Date.now() > request.deadline) {
          showReconnect('The Mac stopped sending the preview.');
        }
        return;
      }
      if (!peer && state.offer?.id === attempt.id && state.offer?.sdp) {
        const next = new RTCPeerConnection({ iceServers: [] });
        const { id } = attempt;
        peer = next;
        next.ontrack = event => {
          if (peer !== next) return;
          video.srcObject = event.streams[0] || new MediaStream([event.track]);
          void play();
        };
        next.onconnectionstatechange = () => {
          if (peer !== next) return;
          if (next.connectionState === 'failed') showReconnect('Connection failed. Check that both devices are on the same Wi-Fi.');
          else if (next.connectionState === 'disconnected') {
            setStatus('viewer-status', 'Connection interrupted');
            $('reconnect').hidden = false;
          } else if (next.connectionState === 'connected') {
            $('reconnect').hidden = true;
          }
          videoStatus();
        };
        await next.setRemoteDescription({ type: 'offer', sdp: state.offer.sdp });
        await next.setLocalDescription(await next.createAnswer());
        await waitForIce(next);
        if (peer === next) {
          await api('view/answer', { id, sdp: next.localDescription.sdp });
          postedAnswer = id;
        }
      }
      if (attempt && peer?.connectionState !== 'connected' && Date.now() > attempt.deadline) {
        showReconnect(postedAnswer ? 'Could not reach the Mac. Check the Wi-Fi connection.' : 'The Mac did not finish connecting.');
      }
    } catch (error) {
      if (error.status === 410 || error.status === 403) {
        approved = false;
        ai = false;
        sessionStorage.removeItem('screenside-viewer');
        auth = '';
        disconnect();
        $('reconnect').hidden = true;
        $('compatibility').hidden = true;
        $('frame-preview').hidden = true;
        $('frame-preview').removeAttribute('src');
        pinned = undefined;
        $('messages').replaceChildren();
        $('question').value = '';
        $('frame-status').textContent = 'Your first question uses the screen visible when you send it.';
        setStatus('viewer-status', error.message);
        setStatus('chat-status', 'This session is closed.');
      } else if (error.status !== 409) {
        showReconnect(error.message);
      }
    } finally {
      if (auth) timer = setTimeout(update, mode === 'frames' && attempt ? 250 : 600);
    }
  }

  function showReconnect(message) {
    disconnect();
    setStatus('viewer-status', message);
    $('reconnect').hidden = !approved;
    $('compatibility').hidden = !approved || mode === 'frames';
  }

  function capture() {
    if (!activeVideo()) throw new Error('Wait for the live image, then try again.');
    pinned = previewFrame || screenJpeg(video);
    $('frame-preview').src = pinned;
    $('frame-preview').hidden = false;
    $('frame-status').textContent = 'Frame selected. Follow-ups use this image until you choose Use current view.';
  }

  function appendMessage(label, value, kind) {
    const entry = document.createElement('article');
    entry.className = 'message ' + kind;
    const name = document.createElement('strong');
    name.textContent = label;
    const body = document.createElement('p');
    body.textContent = value;
    entry.append(name, body);
    $('messages').append(entry);
  }

  $('pair').addEventListener('click', async () => {
    $('pair').disabled = true;
    try {
      const result = await api('join', { invite, name: $('device').value });
      auth = result.viewer;
      sessionStorage.setItem('screenside-viewer', auth);
      history.replaceState(null, '', location.pathname);
      $('pair-form').hidden = true;
      void update();
    } catch (error) {
      setStatus('viewer-status', error.message);
    } finally {
      $('pair').disabled = false;
    }
  });

  $('reconnect').addEventListener('click', async () => {
    try {
      await connect();
    } catch (error) {
      showReconnect(error.message);
    }
  });
  $('compatibility').addEventListener('click', async () => {
    if (!window.confirm('Wi-Fi preview sends live images over local HTTP. Continue on this trusted private network?')) return;
    try {
      await connect('frames');
    } catch (error) {
      showReconnect(error.message);
    }
  });
  $('play').addEventListener('click', () => { void play(); });
  video.addEventListener('playing', videoStatus);
  video.addEventListener('loadeddata', videoStatus);
  video.addEventListener('pause', updateChatControls);
  $('current').addEventListener('click', () => {
    try {
      capture();
    } catch (error) {
      setStatus('chat-status', error.message);
    }
    updateChatControls();
  });
  $('chat-form').addEventListener('submit', async event => {
    event.preventDefault();
    const question = $('question').value.trim();
    if (!question || $('send').disabled) return;
    sending = true;
    updateChatControls();
    setStatus('chat-status', 'Waiting for an answer…');
    const viewerToken = auth;
    try {
      if (!pinned) capture();
      const { answer } = await api('view/chat', { question, frame: pinned });
      if (viewerToken !== auth) return;
      appendMessage('You', question, 'user');
      appendMessage('Assistant', answer, 'assistant');
      $('question').value = '';
      setStatus('chat-status', 'Ask a follow-up or choose Use current view.');
    } catch (error) {
      if (viewerToken === auth) setStatus('chat-status', error.message);
    } finally {
      sending = false;
      updateChatControls();
    }
  });

  window.addEventListener('pagehide', () => {
    clearTimeout(timer);
    disconnect();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted || !auth) return;
    approved = false;
    void update();
  });

  if (invite) {
    auth = '';
    $('pair-form').hidden = false;
    setStatus('viewer-status', 'Request access from the Mac');
  } else if (auth) {
    void update();
  }
}

if (watch) startViewer();
else startHost();
