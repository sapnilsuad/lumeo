/**
 * Lumeo - Background WebRTC Host (Offscreen Document)
 * Runs continuously in the background to keep the mobile WebRTC connection alive
 * regardless of tab refreshes, tab closures, or tab navigation.
 */

(function () {
  let peer = null;
  let activeConnection = null;
  let currentRoomCode = '';
  let isConnected = false;
  let hostReady = false;
  let hostError = null;
  let lastCommandTimestamp = 0;

  console.log('[Lumeo Offscreen] Initializing WebRTC background host...');

  // Initialize room code from storage or generate new
  async function init() {
    try {
      const result = await chrome.runtime.sendMessage({ type: 'GET_ROOM_CODE' });
      if (!result || !result.roomCode) {
        throw new Error(result && result.error ? result.error : 'Background did not provide a room code');
      }
      currentRoomCode = result.roomCode;
      initPeer(currentRoomCode);
    } catch (err) {
      hostError = `Room initialization failed: ${err.message || err}`;
      console.error('[Lumeo Offscreen] Room initialization failed:', err);
      notifyStatus();
    }
  }

  function generateRoomCode() {
    return Math.floor(1000 + Math.random() * 9000).toString();
  }

  function notifyStatus() {
    chrome.runtime.sendMessage({
      type: 'PEER_STATUS_CHANGED',
      roomCode: currentRoomCode,
      isConnected: isConnected,
      hostReady: hostReady,
      hostError: hostError,
      peerId: peer ? peer.id : null
    }).catch(() => {});
  }

  function initPeer(code) {
    if (peer) {
      try {
        peer.destroy();
      } catch (e) {}
      peer = null;
    }

    currentRoomCode = code;
    hostReady = false;
    hostError = null;
    isConnected = false;
    notifyStatus();

    // Uses standard peer ID format for 100% backwards compatibility
    const peerId = `canva-remote-${currentRoomCode}`;
    console.log(`[Lumeo Offscreen] Starting Peer with ID: ${peerId}`);

    try {
      if (typeof Peer !== 'function') {
        throw new Error('PeerJS library failed to load');
      }

      peer = new Peer(peerId, {
        debug: 1,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:global.stun.twilio.com:3478' }
          ]
        }
      });

      peer.on('open', (id) => {
        console.log(`[Lumeo Offscreen] Peer ready: ${id}`);
        hostReady = true;
        hostError = null;
        notifyStatus();
      });

      peer.on('connection', (conn) => {
        console.log('[Lumeo Offscreen] Mobile device connected!', conn.peer);
        activeConnection = conn;
        isConnected = true;
        notifyStatus();

        conn.on('data', (data) => {
          handleIncomingData(data, conn);
        });

        conn.on('close', () => {
          console.log('[Lumeo Offscreen] Mobile connection closed');
          isConnected = false;
          activeConnection = null;
          notifyStatus();
        });

        conn.on('error', (err) => {
          console.error('[Lumeo Offscreen] Connection error:', err);
          isConnected = false;
          activeConnection = null;
          notifyStatus();
        });
      });

      peer.on('error', (err) => {
        console.warn('[Lumeo Offscreen] Peer error:', err);
        hostReady = false;
        hostError = err && (err.type || err.message) ? (err.type || err.message) : 'PeerJS error';
        notifyStatus();
        if (err && err.type === 'unavailable-id') {
          chrome.runtime.sendMessage({ type: 'REFRESH_ROOM_CODE' }, (response) => {
            if (chrome.runtime.lastError || !response || !response.success) {
              hostError = `Could not replace colliding room code: ${chrome.runtime.lastError ? chrome.runtime.lastError.message : 'background did not confirm'}`;
              notifyStatus();
            }
          });
        }
      });

      peer.on('disconnected', () => {
        console.log('[Lumeo Offscreen] Peer disconnected from signaling server, reconnecting...');
        hostReady = false;
        hostError = 'Signaling server disconnected';
        notifyStatus();
        try {
          peer.reconnect();
        } catch (e) {}
      });
    } catch (err) {
      console.error('[Lumeo Offscreen] Failed to initialize PeerJS:', err);
      hostError = `PeerJS initialization failed: ${err.message || err}`;
      notifyStatus();
    }
  }

  function handleIncomingData(data, conn) {
    if (!data) return;

    let action = '';
    if (typeof data === 'string') {
      action = data.toUpperCase();
    } else if (data.action) {
      action = data.action.toUpperCase();
    }

    // Heartbeat ping/pong response
    if (action === 'PING') {
      try {
        conn.send({ action: 'PONG', timestamp: Date.now() });
      } catch (e) {}
      return;
    }

    // Debounce slide command triggers (150ms)
    const now = Date.now();
    if (now - lastCommandTimestamp < 150) {
      return;
    }
    lastCommandTimestamp = now;

    console.log(`[Lumeo Offscreen] Remote action received: ${action}`);

    // Forward command to background service worker to dispatch to the active tab
    chrome.runtime.sendMessage({
      type: 'COMMAND_RECEIVED',
      action: action
    }).catch((err) => {
      console.error('[Lumeo Offscreen] Failed to forward command to background:', err);
    });
  }

  // Handle runtime messages from background service worker
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.target !== 'offscreen') return;

    if (message.type === 'GET_OFFSCREEN_STATUS') {
      sendResponse({
        roomCode: currentRoomCode,
        isConnected: isConnected,
        hostReady: hostReady,
        hostError: hostError,
        peerId: peer ? peer.id : null
      });
      return true;
    }

    if (message.type === 'REFRESH_CODE') {
      const newCode = message.code || generateRoomCode();
      initPeer(newCode);
      sendResponse({ success: true, roomCode: newCode });
      return true;
    }

    if (message.type === 'DISCONNECT') {
      if (activeConnection) {
        try {
          activeConnection.close();
        } catch (e) {}
        activeConnection = null;
      }
      isConnected = false;
      notifyStatus();
      sendResponse({ success: true });
      return true;
    }
  });

  init();
})();
