/**
 * Lumeo - Mobile Controller
 * Ultra-low latency WebRTC (PeerJS) Remote Client
 * Includes automatic reconnection, session persistence, and screen wake lock.
 */

(function () {
  'use strict';

  // DOM Elements
  const statusDot = document.getElementById('status-dot');
  const statusText = document.getElementById('status-text');
  const pairingBanner = document.getElementById('pairing-banner');
  const roomInput = document.getElementById('room-input');
  const btnConnect = document.getElementById('btn-connect');
  const btnCancelConnect = document.getElementById('btn-cancel-connect');
  const btnDisconnect = document.getElementById('btn-disconnect');
  const btnPrev = document.getElementById('btn-prev');
  const btnNext = document.getElementById('btn-next');
  const btnCanvaFullscreen = document.getElementById('btn-canva-fullscreen');
  const btnSoundToggle = document.getElementById('btn-sound-toggle');
  const iconSoundOn = document.getElementById('icon-sound-on');
  const iconSoundOff = document.getElementById('icon-sound-off');
  const btnFullscreen = document.getElementById('btn-fullscreen');
  const btnRoomModal = document.getElementById('btn-room-modal');
  const currentRoomText = document.getElementById('current-room-text');
  const actionFlash = document.getElementById('action-flash');

  // State
  let peer = null;
  let connection = null;
  let currentRoomCode = '';
  let isConnected = false;
  let isConnecting = false;
  let soundEnabled = true;
  let audioCtx = null;
  let wakeLock = null;
  let lastCommandTime = 0;
  let hasSwiped = false;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let connectTimeout = null;
  let connectionAttemptId = 0;
  let manualDisconnect = false;

  // 1. Audio Synthesizer (Tactile Click Sound)
  function initAudio() {
    if (!audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) {
        audioCtx = new AudioContext();
      }
    }
  }

  function playHapticSound(isNext = true) {
    if (!soundEnabled) return;
    try {
      if (!audioCtx) initAudio();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }

      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      
      const now = audioCtx.currentTime;
      const startFreq = isNext ? 580 : 380;
      const endFreq = isNext ? 880 : 260;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.04);

      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

      osc.connect(gain);
      gain.connect(audioCtx.destination);

      osc.start(now);
      osc.stop(now + 0.05);
    } catch (e) {}
  }

  // 2. Haptic Vibration & Flash
  function triggerHaptic() {
    if ('vibrate' in navigator) {
      try {
        navigator.vibrate(50);
      } catch (e) {}
    }
  }

  function triggerActionFlash() {
    if (!actionFlash) return;
    actionFlash.classList.add('flash');
    setTimeout(() => {
      actionFlash.classList.remove('flash');
    }, 100);
  }

  // 3. WebRTC PeerJS Connection
  function clearConnectTimeout() {
    if (connectTimeout) {
      clearTimeout(connectTimeout);
      connectTimeout = null;
    }
  }

  function describePeerError(err) {
    const type = err && err.type ? err.type : '';
    if (type === 'peer-unavailable') return 'Room host is not online';
    if (type === 'network' || type === 'socket-error' || type === 'socket-closed') {
      return 'Cannot reach PeerJS signaling server';
    }
    if (type === 'webrtc') return 'WebRTC failed; network may require a TURN relay';
    return type ? `Connection error (${type})` : 'Connection error';
  }

  function updateConnectionControls() {
    btnConnect.classList.toggle('hidden', isConnecting);
    btnCancelConnect.classList.toggle('hidden', !isConnecting);
    btnDisconnect.classList.toggle('hidden', !isConnected);
    roomInput.disabled = isConnecting;
  }

  function connectToRoom(code, isAutoRetry = false) {
    code = (code || '').trim();
    if (!code || code.length !== 4) {
      if (!isAutoRetry) {
        alert('Please enter a valid 4-digit Room Code.');
      }
      return;
    }

    if (isConnecting) return;

    const attemptId = ++connectionAttemptId;
    manualDisconnect = false;
    currentRoomCode = code;
    currentRoomText.textContent = code;
    pairingBanner.classList.remove('collapsed');
    try {
      localStorage.setItem('slide_remote_last_room', code);
      localStorage.setItem('canva_last_room', code); // Legacy fallback
    } catch (e) {}

    updateStatus('connecting', `Connecting to ${code}...`);
    isConnected = false;
    isConnecting = true;
    stopHeartbeat();
    releaseWakeLock();
    updateConnectionControls();
    clearConnectTimeout();
    connectTimeout = setTimeout(() => {
      if (attemptId === connectionAttemptId && !isConnected && currentRoomCode === code) {
        handleDisconnect('Timed out: host unavailable or WebRTC blocked (TURN may be needed)');
      }
    }, 20000);

    // Clear any pending reconnect timers
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    const previousConnection = connection;
    connection = null;
    if (previousConnection) {
      try { previousConnection.close(); } catch (err) {
        console.warn('Could not close previous connection:', err);
      }
    }

    const previousPeer = peer;
    peer = null;
    if (previousPeer) {
      try { previousPeer.destroy(); } catch (err) {
        console.warn('Could not close previous peer:', err);
      }
    }

    const randomClientId = `mobile-${Math.random().toString(36).substring(2, 9)}`;
    peer = new Peer(randomClientId, {
      debug: 1,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:global.stun.twilio.com:3478' }
        ]
      }
    });
    const activePeer = peer;

    activePeer.on('open', () => {
      if (attemptId !== connectionAttemptId || peer !== activePeer) return;
      const targetPeerId = `canva-remote-${currentRoomCode}`;
      console.log(`Connecting to remote peer: ${targetPeerId}`);

      connection = activePeer.connect(targetPeerId, { reliable: true });
      const activeConnection = connection;

      activeConnection.on('open', () => {
        if (attemptId !== connectionAttemptId || connection !== activeConnection) return;
        clearConnectTimeout();
        console.log('Connected to Lumeo host!');
        isConnected = true;
        isConnecting = false;
        updateStatus('connected', `Connected (${currentRoomCode})`);
        pairingBanner.classList.add('collapsed');
        updateConnectionControls();
        triggerHaptic();
        requestWakeLock();
        startHeartbeat();
      });

      activeConnection.on('data', (data) => {
        // Handle pong or incoming signals from extension host
        if (data && data.action === 'PONG') {
          // Heartbeat healthy
        }
      });

      activeConnection.on('close', () => {
        if (attemptId !== connectionAttemptId) return;
        clearConnectTimeout();
        console.log('Connection closed');
        handleDisconnect('Disconnected');
      });

      activeConnection.on('error', (err) => {
        if (attemptId !== connectionAttemptId) return;
        clearConnectTimeout();
        console.error('DataChannel error:', err);
        handleDisconnect(describePeerError(err));
      });
    });

    activePeer.on('error', (err) => {
      if (attemptId !== connectionAttemptId) return;
      clearConnectTimeout();
      console.error('Peer error:', err);
      handleDisconnect(describePeerError(err));
    });
  }

  function handleDisconnect(reason) {
    clearConnectTimeout();
    isConnected = false;
    isConnecting = false;
    stopHeartbeat();
    releaseWakeLock();
    updateStatus('disconnected', reason);
    updateConnectionControls();

    // Auto-reconnect if not deliberately disconnected by user
    if (!manualDisconnect && currentRoomCode && currentRoomCode.length === 4) {
      if (!reconnectTimer) {
        const retryDelay = reason.startsWith('Timed out:') ? 10000 : 2500;
        console.log(`[Lumeo] Scheduling auto-reconnect in ${retryDelay / 1000} seconds...`);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (!isConnected && !manualDisconnect) {
            connectToRoom(currentRoomCode, true);
          }
        }, retryDelay);
      }
    }
  }

  function stopConnection(reason) {
    manualDisconnect = true;
    connectionAttemptId += 1;
    clearConnectTimeout();

    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    stopHeartbeat();
    const activeConnection = connection;
    connection = null;
    const activePeer = peer;
    peer = null;
    isConnected = false;
    isConnecting = false;

    if (activeConnection) {
      try { activeConnection.close(); } catch (err) {
        console.warn('Could not close connection:', err);
      }
    }
    if (activePeer) {
      try { activePeer.destroy(); } catch (err) {
        console.warn('Could not close peer:', err);
      }
    }

    releaseWakeLock();
    try {
      localStorage.removeItem('slide_remote_last_room');
      localStorage.removeItem('canva_last_room');
    } catch (err) {
      console.warn('Could not clear saved room code:', err);
    }

    updateStatus('disconnected', reason);
    pairingBanner.classList.remove('collapsed');
    updateConnectionControls();
    roomInput.focus();
    roomInput.select();
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (connection && connection.open) {
        try {
          connection.send({ action: 'PING', timestamp: Date.now() });
        } catch (e) {
          handleDisconnect('Ping Failed');
        }
      }
    }, 5000);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function updateStatus(state, text) {
    statusDot.className = 'status-dot ' + state;
    statusText.textContent = text;
    const ribbon = document.getElementById('status-ribbon');
    if (ribbon) {
      if (state === 'connected') ribbon.classList.add('connected');
      else ribbon.classList.remove('connected');
    }
  }

  // 4. Command Dispatcher with Debounce Throttle
  function sendCommand(action) {
    const now = Date.now();
    // Debounce to strictly ensure 1 trigger per 200ms
    if (now - lastCommandTime < 200) {
      return;
    }
    lastCommandTime = now;

    initAudio();
    triggerHaptic();
    triggerActionFlash();
    playHapticSound(action === 'NEXT');

    if (connection && connection.open) {
      connection.send({ action: action, timestamp: now });
      console.log(`Sent command: ${action}`);
    } else {
      console.warn('Not connected to Lumeo.');
      if (!isConnected) {
        pairingBanner.classList.remove('collapsed');
      }
    }
  }

  // 5. Screen Wake Lock
  async function requestWakeLock() {
    if ('wakeLock' in navigator) {
      try {
        const requestedWakeLock = await navigator.wakeLock.request('screen');
        if (!isConnected) {
          await requestedWakeLock.release();
          return;
        }
        wakeLock = requestedWakeLock;
        console.log('Screen Wake Lock active');
      } catch (err) {
        console.warn('Wake Lock error:', err);
      }
    }
  }

  async function releaseWakeLock() {
    if (!wakeLock) return;
    const activeWakeLock = wakeLock;
    wakeLock = null;
    try {
      await activeWakeLock.release();
    } catch (err) {
      console.warn('Wake Lock release error:', err);
    }
  }

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') {
      if (wakeLock !== null) {
        await requestWakeLock();
      }
      // Re-verify connection upon returning to tab
      if (!isConnected && currentRoomCode && !manualDisconnect) {
        connectToRoom(currentRoomCode, true);
      }
    }
  });

  // 6. Swipe Gestures with Double-Trigger Guard
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;

  document.addEventListener('touchstart', (e) => {
    touchStartX = e.changedTouches[0].screenX;
    touchStartY = e.changedTouches[0].screenY;
    touchStartTime = Date.now();
    hasSwiped = false;
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    const deltaX = e.changedTouches[0].screenX - touchStartX;
    const deltaY = e.changedTouches[0].screenY - touchStartY;
    const elapsedTime = Date.now() - touchStartTime;

    // Minimum swipe threshold of 75px
    if (elapsedTime < 400 && Math.abs(deltaX) > 75 && Math.abs(deltaX) > Math.abs(deltaY) * 1.8) {
      hasSwiped = true;
      if (deltaX < 0) {
        sendCommand('NEXT');
      } else {
        sendCommand('PREV');
      }
    }
  }, { passive: true });

  // 7. Button Listeners
  btnNext.addEventListener('click', (e) => {
    e.preventDefault();
    if (!hasSwiped) {
      sendCommand('NEXT');
    }
    hasSwiped = false;
  });

  btnPrev.addEventListener('click', (e) => {
    e.preventDefault();
    if (!hasSwiped) {
      sendCommand('PREV');
    }
    hasSwiped = false;
  });

  if (btnCanvaFullscreen) {
    btnCanvaFullscreen.addEventListener('click', (e) => {
      e.preventDefault();
      sendCommand('PRESENT');
    });
  }

  // Keyboard navigation fallback
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ') {
      sendCommand('NEXT');
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      sendCommand('PREV');
    }
  });

  btnConnect.addEventListener('click', () => {
    manualDisconnect = false;
    connectToRoom(roomInput.value);
  });

  btnCancelConnect.addEventListener('click', () => {
    stopConnection('Connection cancelled');
  });

  btnDisconnect.addEventListener('click', () => {
    stopConnection('Disconnected');
  });

  roomInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      manualDisconnect = false;
      connectToRoom(roomInput.value);
    }
  });

  btnRoomModal.addEventListener('click', () => {
    if (isConnecting) {
      pairingBanner.classList.remove('collapsed');
    } else {
      pairingBanner.classList.toggle('collapsed');
    }
    if (!isConnecting && !pairingBanner.classList.contains('collapsed')) {
      roomInput.focus();
    }
  });

  btnSoundToggle.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    iconSoundOn.classList.toggle('hidden', !soundEnabled);
    iconSoundOff.classList.toggle('hidden', soundEnabled);
  });

  btnFullscreen.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  });

  // 8. Auto-Connect on Init (URL parameter or localStorage)
  function init() {
    updateConnectionControls();
    const urlParams = new URLSearchParams(window.location.search);
    const roomParam = urlParams.get('room');
    const savedRoom = localStorage.getItem('slide_remote_last_room') || localStorage.getItem('canva_last_room');
    const targetRoom = (roomParam && roomParam.length === 4) ? roomParam : ((savedRoom && savedRoom.length === 4) ? savedRoom : null);

    if (targetRoom) {
      roomInput.value = targetRoom;
      currentRoomText.textContent = targetRoom;
      // Automatically connect without requiring manual click!
      connectToRoom(targetRoom, true);
    }
  }

  init();
})();
