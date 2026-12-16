import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth, isConfigured, googleSignIn, registerDevice, listenForIncoming, listenToCall, setCallStatus, beginCall, finishCall, sendControl, listenToControl, sendRobotCmd, setRobotActiveCall, clearRobotActiveCall } from './firebase/client.js';
import { CallSession } from './call/session.js';
import { AppState } from './ui/state-machine.js';
import './styles.css';

const root = document.querySelector('#app');
const state = new AppState();
let user = null;
let role = null;
let pairCode = '';
let presenceState = 'connecting';
let callSession = null;
let callId = null;
let stopPresence = null;
let stopIncoming = null;
let stopCall = null;
let stopControl = null;
let ringAudio;
let ringtoneContext = null;
let moveTimer;
let lastDirection = 'stop';
let lastRobotDirection = 'stop';
let busy = false;

const petSvg = (mood = 'idle') => `<div class="pet ${mood}" aria-label="Telepety pet face">
  <div class="ear ear-left"></div><div class="ear ear-right"></div><div class="face">
    <div class="eyes"><i></i><i></i></div><div class="cheeks"><i></i><i></i></div><div class="mouth"></div>
  </div><span class="pet-sparkle sparkle-one">✦</span><span class="pet-sparkle sparkle-two">·</span>
</div>`;

function setScreen(screen, content) {
  state.current = screen;
  root.innerHTML = content;
  bindShared();
}

function header(label = 'TELEPETY') {
  return `<header class="topbar"><div class="brand"><span class="brand-mark">✦</span><span>${label}</span></div>${user ? `<button class="account" id="account-button" title="Sign out"><span>${escapeHtml(user.displayName?.split(' ')[0] || 'Account')}</span><span class="avatar">${escapeHtml((user.displayName || user.email || '?')[0].toUpperCase())}</span></button>` : ''}</header>`;
}

function escapeHtml(value = '') { return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
function showError(message, target = '#notice') { const el = document.querySelector(target); if (el) { el.textContent = message; el.hidden = false; } }

function renderSetup(error = '') {
  setScreen('setup', `${header()}<section class="setup-layout"><div class="welcome-copy"><span class="eyebrow">A little friend, always close</span><h1>Your pet robot,<br><em>a call away.</em></h1><p>Keep Telepety close by. When someone you love calls, the pet face opens into a live video call.</p><ul class="feature-list"><li><span>01</span> One link works across phones</li><li><span>02</span> Live video and voice</li><li><span>03</span> Remote direction controls</li></ul></div><div class="setup-card">${petSvg('happy')}<div class="setup-card-copy"><span class="eyebrow">TELEPETY DEMO</span><h2>Let’s meet.</h2><p>Sign in with Google on both phones. One becomes Telepety, the other the caller.</p></div>${!isConfigured ? `<div class="notice" id="notice">${error || 'Connect a Firebase project to enable two-device calls. See SETUP.md.'}</div>` : `<button class="button button-google" id="google-signin"><span class="google-g">G</span>Continue with Google</button><div class="notice" id="notice" hidden></div><p class="privacy-note">Your call is private to the two signed-in accounts.</p>`}</div></section><footer>Made for the ones you miss <span>♥</span></footer>`);
  document.querySelector('#google-signin')?.addEventListener('click', async () => {
    try { await googleSignIn(); } catch (error) { showError(authError(error)); }
  });
}

function renderRolePicker() {
  setScreen('role', `${header()}<section class="role-layout"><div>${petSvg('happy')}<div class="role-title"><span class="eyebrow">HELLO, ${escapeHtml((user.displayName || 'FRIEND').split(' ')[0].toUpperCase())}</span><h1>Where should<br>we go today?</h1><p>This device can be Telepety, or it can call Telepety.</p></div></div><div class="role-cards"><button class="role-card pet-card" id="role-pet"><span class="role-icon">✦</span><span class="eyebrow">THIS IS THE ROBOT</span><strong>Be Telepety</strong><small>Show the pet face and answer calls on this phone.</small><span class="card-arrow">↗</span></button><button class="role-card caller-card" id="role-caller"><span class="role-icon">↗</span><span class="eyebrow">CALL YOUR PET</span><strong>Call Telepety</strong><small>Enter its one-time pairing code to connect.</small><span class="card-arrow">↗</span></button></div></section><div class="notice role-notice" id="notice" hidden></div>`);
  document.querySelector('#role-pet').addEventListener('click', () => startRole('pet'));
  document.querySelector('#role-caller').addEventListener('click', () => startRole('caller'));
}

function renderPet(mood = 'idle', status = 'I’m right here.') {
  const emotion = mood === 'happy' ? 'happy' : mood === 'listening' ? 'listening' : mood === 'sleepy' ? 'sleepy' : 'idle';
  const presenceLabel = presenceState === 'online' ? 'Ready for a call' : presenceState === 'error' ? 'Not connected to Firebase' : 'Connecting to Firebase…';
  setScreen('pet', `${header()}<section class="pet-home"><div class="pet-status"><span class="live-dot"></span><span>${escapeHtml(status)}</span></div>${petSvg(emotion)}<div class="pet-caption"><span class="eyebrow">YOUR TELEPETY</span><h1>${mood === 'sleepy' ? 'Getting sleepy…' : mood === 'listening' ? 'I’m listening.' : mood === 'happy' ? 'Yay, you’re here!' : 'Miss you already.'}</h1><p>Share this private pairing code with the caller.</p></div><div class="pair-code-card"><span class="eyebrow">YOUR PAIRING CODE</span><strong id="pair-code">${formatPairCode(pairCode)}</strong><button class="copy-code" id="copy-code">Copy code</button></div><div class="pet-footer"><span class="connection-label"><span class="live-dot"></span><span id="presence-label">${presenceLabel}</span></span><span class="pet-hint" id="presence-help">${presenceState === 'error' ? 'Check internet access, then reload this page.' : 'Keep this screen open so Telepety can hear the ring.'}</span></div></section>`);
  document.querySelector('#copy-code')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(pairCode); document.querySelector('#copy-code').textContent = 'Copied'; } catch { showError('Select and share the code manually.'); } });
  bindShared();
}

function renderIncoming(name) {
  setScreen('ringing', `${header()}<section class="incoming-screen"><div class="incoming-label"><span class="live-dot pulse"></span> INCOMING VIDEO CALL</div>${petSvg('listening')}<h1>${escapeHtml(name || 'Someone special')}<br>is calling</h1><p>Pick up to bring them to Telepety.</p><div class="call-actions"><button class="round-action decline" id="decline-call" aria-label="Decline call">×</button><button class="round-action accept" id="accept-call" aria-label="Accept call">⌕</button></div><div class="action-labels"><span>Decline</span><span>Answer</span></div></section>`);
  document.querySelector('#accept-call').addEventListener('click', acceptCall);
  document.querySelector('#decline-call').addEventListener('click', () => closeCall('declined'));
  playRingtone();
}

function renderCaller(error = '') {
  setScreen('caller', `${header()}<section class="caller-layout"><div class="caller-intro">${petSvg('happy')}<span class="eyebrow">YOUR PET IS WAITING</span><h1>Let’s go say<br><em>hello.</em></h1><p>Use the private pairing code shown on the Telepety phone.</p></div><form id="dial-form" class="dial-card"><label for="target-code">Telepety pairing code</label><div class="input-wrap"><span>✦</span><input id="target-code" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" maxlength="14" placeholder="ABCD-EFGH-JKLM" required></div><p class="helper">The code is visible on the Telepety screen. It changes when that device signs out.</p><button class="button button-primary" id="call-button" type="submit"><span>Call Telepety</span><span>↗</span></button><div class="notice" id="notice" ${error ? '' : 'hidden'}>${escapeHtml(error)}</div><div class="demo-tip"><span>✦</span><p><strong>Free Firebase setup</strong><br>Calls use Google sign-in and Firebase Realtime Database. No billing plan is needed.</p></div></form></section><footer>Keep the Telepety app open to receive the call</footer>`);
  document.querySelector('#dial-form').addEventListener('submit', dial);
}

function renderCalling(label = 'Calling Telepety…') {
  setScreen('calling', `${header()}<section class="calling-screen">${petSvg('listening')}<span class="eyebrow">${escapeHtml(label.toUpperCase())}</span><h1>Waiting for<br>Telepety to answer</h1><p>The other phone will light up when the call arrives.</p><button class="button button-quiet" id="cancel-call">Cancel call</button><div class="notice" id="notice" hidden></div></section>`);
  document.querySelector('#cancel-call').addEventListener('click', () => closeCall('ended'));
}

function renderLive() {
  const isCaller = role === 'caller';
  setScreen('live', `${header()}<section class="live-layout"><div class="video-stage"><video id="remote-video" autoplay playsinline></video><div class="video-placeholder" id="video-placeholder"><div class="video-pet">${petSvg('happy')}</div><strong>Connecting video…</strong><span>Give the call a moment</span></div><div class="remote-label"><span class="live-dot"></span>${isCaller ? 'Telepety' : escapeHtml(user.displayName || 'Caller')}</div><video class="local-video" id="local-video" autoplay playsinline muted></video><div class="live-top"><span class="eyebrow">TELEPETY CALL</span><span class="call-duration" id="call-duration">00:00</span></div></div><div class="call-sidebar"><span class="eyebrow">${isCaller ? 'YOU ARE CALLING' : 'YOU ARE WITH'}</span><h1>${isCaller ? 'Telepety' : escapeHtml(user.displayName || 'Your friend')}</h1><p class="call-status" id="call-status">Connecting securely…</p>${isCaller ? `<div class="direction-panel"><span class="eyebrow">MOVE TELEPETY</span><div class="dpad"><button class="move-key up" data-direction="forward" aria-label="Forward">↑</button><button class="move-key left" data-direction="left" aria-label="Left">←</button><button class="move-key stop" data-direction="stop" aria-label="Stop">■</button><button class="move-key right" data-direction="right" aria-label="Right">→</button><button class="move-key down" data-direction="back" aria-label="Back">↓</button></div><p class="control-hint">Hold a direction to move. Release to stop.</p></div>` : `<div class="robot-status"><span class="robot-status-icon">✦</span><div><strong>Telepety controls</strong><span id="robot-command">Waiting for movement</span></div></div>`}<div class="call-bottom"><button id="mute-button" class="icon-button" aria-label="Mute microphone">◖</button><button id="camera-button" class="icon-button" aria-label="Turn camera off">▣</button><button id="hangup-button" class="hangup-button" aria-label="End call">×</button><span>Microphone</span><span>Camera</span><span>End call</span></div></div></section>`);
  document.querySelector('#hangup-button').addEventListener('click', () => closeCall('ended'));
  setupMediaControls();
  if (isCaller) setupDirectionControls();
  else setupCommandDisplay();
  startDuration();
}

function bindShared() {
  document.querySelector('#account-button')?.addEventListener('click', async () => {
    const uid = user?.uid;
    await stopPresence?.();
    stopPresence = null;
    if (uid) localStorage.removeItem(`telepety-pair-code:${uid}`);
    cleanup();
    try { await signOut(auth); } finally { user = null; role = null; renderSetup(); }
  });
}

function startRole(nextRole) {
  role = nextRole;
  // Prime browser audio while the user is still clicking the role button so
  // a later Firebase-triggered ringtone is allowed to play on mobile/desktop.
  if (nextRole === 'pet' && typeof AudioContext !== 'undefined') {
    try {
      ringtoneContext ||= new AudioContext();
      ringtoneContext.resume().catch(() => {});
    } catch { /* audio may be unavailable on this device */ }
  }
  localStorage.setItem(`telepety-role:${user.uid}`, nextRole);
  stopPresence?.();
  stopPresence = null;
  if (nextRole === 'pet') {
    pairCode = getOrCreatePairCode(user.uid);
    presenceState = 'connecting';
    stopPresence = registerDevice(pairCode, user.uid, (nextState, error) => {
      presenceState = nextState;
      const label = document.querySelector('#presence-label');
      const help = document.querySelector('#presence-help');
      if (label) label.textContent = nextState === 'online' ? 'Ready for a call' : nextState === 'error' ? 'Not connected to Firebase' : 'Connecting to Firebase…';
      if (help) help.textContent = nextState === 'error' ? `Presence error: ${error?.message || 'Check internet access and reload.'}` : 'Keep this screen open so Telepety can hear the ring.';
      // Wait until the device owner record exists before opening the inbox.
      // Realtime Database rules authorize this listener by checking that record.
      if (nextState === 'online' && !stopIncoming) {
        stopIncoming = listenForIncoming(pairCode, (id, invite) => {
          if (state.current !== 'pet' || !invite) return;
          callId = id;
          renderIncoming(invite.callerName);
          stopCall = listenToCall(id, (data) => {
            if (!data) return;
            if (data.status === 'ended' || data.status === 'declined') cleanupAndReturn('pet');
          });
        }, (listenError) => {
          presenceState = 'error';
          const statusLabel = document.querySelector('#presence-label');
          const statusHelp = document.querySelector('#presence-help');
          if (statusLabel) statusLabel.textContent = 'Call alerts not connected';
          if (statusHelp) statusHelp.textContent = `Firebase could not open the call inbox: ${listenError.message}`;
        });
      }
    });
    stopIncoming?.();
    stopIncoming = null;
    renderPet();
  } else { pairCode = ''; renderCaller(); }
}

async function dial(event) {
  event.preventDefault();
  if (busy) return;
  busy = true;
  const button = document.querySelector('#call-button');
  button.disabled = true;
  button.innerHTML = '<span>Calling…</span><span>· · ·</span>';
  const code = normalizePairCode(document.querySelector('#target-code').value);
  try {
    const result = await beginCall(code, user);
    callId = result.callId;
    pairCode = code;
    renderCalling();
    stopCall = listenToCall(callId, async (data) => {
      if (!data) return;
      if (data.status === 'accepted' && !callSession) await startLive('caller');
      if (data.status === 'declined') { cleanup(); renderCaller('Telepety declined the call.'); }
      if (data.status === 'ended') {
        const endedCallId = callId;
        await sendRobotCmd('stop').catch(() => {});
        lastRobotDirection = 'stop';
        await clearRobotActiveCall(endedCallId).catch(() => {});
        cleanupAndReturn('caller');
      }
    });
  } catch (error) {
    renderCaller(callError(error));
  } finally { busy = false; }
}

async function acceptCall() {
  stopRingtone();
  if (!callId || busy) return;
  busy = true;
  try {
    await setCallStatus(callId, 'accepted');
    await setRobotActiveCall(callId);
    await startLive('callee');
  } catch (error) {
    if (callId) finishCall(callId, 'ended', pairCode).catch(() => {});
    showError(callError(error));
    cleanupAndReturn('pet');
  } finally { busy = false; }
}

async function startLive(side) {
  if (!callId || callSession) return;
  role = side === 'caller' ? 'caller' : 'pet';
  renderLive();
  try {
    callSession = new CallSession(callId, side,
      (stream) => { const video = document.querySelector('#remote-video'); const placeholder = document.querySelector('#video-placeholder'); if (video) { video.srcObject = stream; video.play().catch(() => {}); } if (placeholder) placeholder.hidden = true; },
      (connectionState) => { const status = document.querySelector('#call-status'); if (status) status.textContent = connectionState === 'connected' ? 'Connected · encrypted peer-to-peer video' : connectionState === 'failed' ? 'Connection failed. Try another network or add TURN settings.' : `Call ${connectionState}…`; },
      (command) => { const el = document.querySelector('#robot-command'); if (el) el.textContent = command.direction === 'stop' ? 'Stopped' : `Moving ${command.direction}`; }
    );
    await callSession.start();
    const localVideo = document.querySelector('#local-video');
    if (localVideo && callSession.localStream) localVideo.srcObject = callSession.localStream;
  } catch (error) {
    showError(error.name === 'NotAllowedError' ? 'Allow camera and microphone access, then accept the call again.' : error.message, '.call-sidebar .notice');
    const fallback = document.querySelector('.call-sidebar .notice');
    if (!fallback) { const status = document.querySelector('#call-status'); if (status) status.textContent = error.message; }
  }
}

function setupMediaControls() {
  document.querySelector('#mute-button')?.addEventListener('click', (event) => {
    const tracks = callSession?.localStream?.getAudioTracks() || [];
    tracks.forEach((track) => { track.enabled = !track.enabled; });
    event.currentTarget.classList.toggle('muted', tracks.some((track) => !track.enabled));
  });
  document.querySelector('#camera-button')?.addEventListener('click', (event) => {
    const tracks = callSession?.localStream?.getVideoTracks() || [];
    tracks.forEach((track) => { track.enabled = !track.enabled; });
    event.currentTarget.classList.toggle('muted', tracks.some((track) => !track.enabled));
  });
}

function setupDirectionControls() {
  const send = (direction) => {
    const dc = callSession?.controlChannel;
    if (dc?.readyState === 'open') dc.send(JSON.stringify({ direction, sentAt: Date.now() }));
    else if (callId) sendControl(callId, { direction, source: 'firebase-fallback' }).catch(() => {});
    lastRobotDirection = direction;
    sendRobotCmd(direction).catch(() => {});
  };
  document.querySelectorAll('[data-direction]').forEach((button) => {
    button.style.touchAction = 'none';
    const start = (event) => {
      event.preventDefault();
      clearInterval(moveTimer);
      const direction = button.dataset.direction;
      lastDirection = direction;
      if (direction === 'stop') {
        send('stop');
        button.classList.remove('pressed');
        return;
      }
      send(direction);
      button.classList.add('pressed');
      if (direction !== 'stop') moveTimer = setInterval(() => send(direction), 350);
    };
    const stop = () => {
      clearInterval(moveTimer); moveTimer = null;
      document.querySelector('.move-key.pressed')?.classList.remove('pressed');
      if (lastDirection !== 'stop') send('stop');
      lastDirection = 'stop';
    };
    button.addEventListener('pointerdown', start);
    button.addEventListener('pointerup', stop);
    button.addEventListener('pointercancel', stop);
    button.addEventListener('pointerleave', (event) => { if (event.buttons) stop(); });
    button.addEventListener('contextmenu', (event) => event.preventDefault());
    button.addEventListener('dragstart', (event) => event.preventDefault());
  });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && lastDirection !== 'stop') {
    clearInterval(moveTimer);
    moveTimer = null;
    document.querySelector('.move-key.pressed')?.classList.remove('pressed');
    lastDirection = 'stop';
    sendRobotCmd('stop').catch(() => {});
    lastRobotDirection = 'stop';
    const dc = callSession?.controlChannel;
    if (dc?.readyState === 'open') dc.send(JSON.stringify({ direction: 'stop', sentAt: Date.now() }));
    else if (callId) sendControl(callId, { direction: 'stop', source: 'firebase-fallback' }).catch(() => {});
  }
});

function setupCommandDisplay() {
  stopControl?.();
  stopControl = listenToControl(callId, (control) => {
    const label = document.querySelector('#robot-command');
    if (label && control) label.textContent = control.direction === 'stop' ? 'Stopped' : `Moving ${control.direction}`;
  });
}

function startDuration() {
  const start = Date.now();
  const label = document.querySelector('#call-duration');
  clearInterval(window.callClock);
  window.callClock = setInterval(() => {
    if (!label?.isConnected) { clearInterval(window.callClock); return; }
    const elapsed = Math.floor((Date.now() - start) / 1000);
    label.textContent = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
  }, 1000);
}

async function closeCall(status) {
  stopRingtone();
  clearInterval(moveTimer);
  const endingCallId = callId;
  if (role === 'caller' && endingCallId) {
    await sendRobotCmd('stop').catch(() => {});
    lastRobotDirection = 'stop';
  }
  if (callId) {
    try { if (status === 'declined') await finishCall(callId, 'declined', pairCode); else await finishCall(callId, 'ended', pairCode); } catch { /* best effort */ }
  }
  if (role === 'caller' && endingCallId) await clearRobotActiveCall(endingCallId).catch(() => {});
  cleanupAndReturn(role === 'caller' ? 'caller' : 'pet');
}

function cleanupAndReturn(next) {
  cleanup();
  if (next === 'pet' && user) { role = 'pet'; renderPet('happy', 'Your friend has left.'); setTimeout(() => { if (state.current === 'pet') renderPet(); }, 2200); }
  else if (user) { role = 'caller'; renderCaller(); }
}

function cleanup() {
  stopRingtone();
  clearInterval(moveTimer);
  clearInterval(window.callClock);
  moveTimer = null;
  lastDirection = 'stop';
  callSession?.stop(); callSession = null;
  stopCall?.(); stopCall = null;
  stopControl?.(); stopControl = null;
  callId = null;
  busy = false;
}

function playRingtone() {
  stopRingtone();
  try {
    const context = ringtoneContext || new AudioContext();
    ringtoneContext = context;
    const play = () => {
      if (!document.querySelector('#accept-call')) return;
      const oscillator = context.createOscillator(); const gain = context.createGain();
      oscillator.type = 'sine'; oscillator.frequency.value = 740; gain.gain.value = 0.035;
      oscillator.connect(gain); gain.connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime + 0.22);
      ringAudio = setTimeout(play, 980);
    };
    context.resume().then(play).catch(() => {});
  } catch { /* muted device or unsupported audio context */ }
}
function stopRingtone() { clearTimeout(ringAudio); ringAudio = null; }

function callError(error) {
  const code = error.code || '';
  if (code.includes('not-found')) return 'That pairing code is incorrect or the Telepety phone is offline.';
  if (code.includes('unavailable')) return 'Telepety is offline. Open its app and keep it signed in.';
  if (code.includes('permission-denied')) return 'Your account is not allowed to make this call.';
  return error.message || 'The call could not start. Check your connection and try again.';
}
function authError(error) { return error.code === 'auth/unauthorized-domain' ? 'This site is not yet listed as an authorized domain in Firebase Authentication.' : error.message; }

function getOrCreatePairCode(uid) {
  const key = `telepety-pair-code:${uid}`;
  let code = localStorage.getItem(key);
  if (!code) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    code = Array.from(bytes, (byte) => alphabet[byte & 31]).join('');
    localStorage.setItem(key, code);
  }
  return code;
}
function normalizePairCode(value) { return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function formatPairCode(value) { return value ? value.match(/.{1,4}/g).join('-') : '••••-••••-••••'; }

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/service-worker.js').catch(() => {});

if (!isConfigured) renderSetup();
else onAuthStateChanged(auth, (nextUser) => {
  user = nextUser;
  if (!user) { stopPresence?.(); stopIncoming?.(); cleanup(); renderSetup(); return; }
  const saved = localStorage.getItem(`telepety-role:${user.uid}`);
  if (saved === 'pet') startRole('pet');
  else if (saved === 'caller') startRole('caller');
  else renderRolePicker();
});
