/**
 * Lumeo - Background Service Worker (Manifest V3)
 * Manages offscreen WebRTC document lifecycle and routes commands to active presentation tabs.
 */

const OFFSCREEN_URL = 'offscreen.html';

let cachedStatus = {
  roomCode: '----',
  isConnected: false,
  hostReady: false,
  hostError: null,
  peerId: null
};

function generateRoomCode() {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

// 1. Offscreen Document Manager
async function hasOffscreenDocument() {
  if ('getContexts' in chrome.runtime) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument() {
  try {
    const exists = await hasOffscreenDocument();
    if (exists) return;

    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['WEB_RTC'],
      justification: 'Keep WebRTC PeerJS connection alive for wireless slide control'
    });
    console.log('[Lumeo Background] Offscreen document created successfully.');
  } catch (err) {
    // If it already exists or concurrent creation happened, ignore
    if (!err.message || !err.message.includes('Only a single offscreen document may be created')) {
      console.warn('[Lumeo Background] Error creating offscreen document:', err);
      cachedStatus.hostReady = false;
      cachedStatus.hostError = `Offscreen startup failed: ${err.message || err}`;
    }
  }
}

// Ensure offscreen document is started
chrome.runtime.onStartup.addListener(() => {
  ensureOffscreenDocument();
});

chrome.runtime.onInstalled.addListener(() => {
  ensureOffscreenDocument();
});

// Run check immediately on service worker boot
ensureOffscreenDocument();

// 2. Dispatch Slide Command to the Active Tab
async function dispatchToActiveTab(action) {
  try {
    // Query active tab in the focused or current window
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs[0] || (await chrome.tabs.query({ active: true }))[0];

    if (!tab || !tab.id) {
      console.log('[Lumeo Background] No active tab found to dispatch command.');
      return;
    }

    // Ignore Chrome internal pages where content scripts cannot execute
    if (tab.url && (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://') || tab.url.startsWith('about:'))) {
      console.log('[Lumeo Background] Active tab is a protected browser page:', tab.url);
      return;
    }

    const sendCommand = () => {
      chrome.tabs.sendMessage(tab.id, { type: 'SIMULATE_KEY', action: action }, (response) => {
        if (chrome.runtime.lastError) {
          console.warn('[Lumeo Background] Could not send command to tab:', chrome.runtime.lastError.message);
        } else if (!response || !response.success) {
          console.warn('[Lumeo Background] Tab did not confirm command:', action);
        }
      });
    };

    chrome.tabs.sendMessage(tab.id, { type: 'SIMULATE_KEY', action: action }, (response) => {
      const sendError = chrome.runtime.lastError && chrome.runtime.lastError.message;
      if (!sendError) {
        if (!response || !response.success) {
          console.warn('[Lumeo Background] Tab did not confirm command:', action);
        }
        return;
      }

      // Tabs already open during extension reload need a one-time content-script injection.
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js']
      }).then(sendCommand).catch((err) => {
        console.warn('[Lumeo Background] Could not inject content script:', err);
      });
    });
  } catch (e) {
    console.warn('[Lumeo Background] Error dispatching to active tab:', e);
  }
}

// 3. Central Runtime Message Listener
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Messages from offscreen document
  if (message.type === 'PEER_STATUS_CHANGED') {
    cachedStatus.roomCode = message.roomCode || cachedStatus.roomCode;
    cachedStatus.isConnected = Boolean(message.isConnected);
    cachedStatus.hostReady = Boolean(message.hostReady);
    cachedStatus.hostError = message.hostError || null;
    cachedStatus.peerId = message.peerId || cachedStatus.peerId;
    return false;
  }

  if (message.type === 'COMMAND_RECEIVED') {
    dispatchToActiveTab(message.action);
    return false;
  }

  if (message.type === 'GET_ROOM_CODE') {
    (async () => {
      const data = await chrome.storage.local.get(['slideRemoteRoomCode']);
      let roomCode = data.slideRemoteRoomCode;
      if (!roomCode || !/^\d{4}$/.test(roomCode)) {
        roomCode = generateRoomCode();
        await chrome.storage.local.set({ slideRemoteRoomCode: roomCode });
      }
      cachedStatus.roomCode = roomCode;
      sendResponse({ roomCode: roomCode });
    })().catch((err) => {
      sendResponse({ error: `Room code storage failed: ${err.message || err}` });
    });
    return true;
  }

  // Messages from extension popup
  if (message.type === 'GET_STATUS') {
    (async () => {
      await ensureOffscreenDocument();

      try {
        const offscreenStatus = await chrome.runtime.sendMessage({
          target: 'offscreen',
          type: 'GET_OFFSCREEN_STATUS'
        });
        if (offscreenStatus) {
          cachedStatus.roomCode = offscreenStatus.roomCode || cachedStatus.roomCode;
          cachedStatus.isConnected = Boolean(offscreenStatus.isConnected);
          cachedStatus.hostReady = Boolean(offscreenStatus.hostReady);
          cachedStatus.hostError = offscreenStatus.hostError || null;
          cachedStatus.peerId = offscreenStatus.peerId || cachedStatus.peerId;
        }
      } catch (err) {
        cachedStatus.hostReady = false;
        cachedStatus.hostError = `Offscreen host did not respond: ${err.message || err}`;
      }

      // Retrieve current active tab info for the popup header
      let activeTabInfo = { title: '', url: '', isControllable: true };
      try {
        const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const tab = tabs[0] || (await chrome.tabs.query({ active: true }))[0];
        if (tab) {
          activeTabInfo.title = tab.title || '';
          activeTabInfo.url = tab.url || '';
          if (tab.url && (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://') || tab.url.startsWith('about:'))) {
            activeTabInfo.isControllable = false;
          }
        }
      } catch (err) {}

      // Get stored room code if cache is empty
      if (!cachedStatus.roomCode || cachedStatus.roomCode === '----') {
        const data = await chrome.storage.local.get(['slideRemoteRoomCode']);
        if (data.slideRemoteRoomCode) cachedStatus.roomCode = data.slideRemoteRoomCode;
      }

      sendResponse({
        ...cachedStatus,
        activeTab: activeTabInfo
      });
    })();
    return true;
  }

  if (message.type === 'REFRESH_ROOM_CODE') {
    (async () => {
      await ensureOffscreenDocument();
      const newCode = generateRoomCode();
      await chrome.storage.local.set({ slideRemoteRoomCode: newCode });
      cachedStatus.roomCode = newCode;
      cachedStatus.isConnected = false;
      cachedStatus.hostReady = false;
      cachedStatus.hostError = null;

      chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'REFRESH_CODE',
        code: newCode
      }, (res) => {
        sendResponse({ success: true, roomCode: newCode });
      });
    })();
    return true;
  }

  if (message.type === 'DISCONNECT_MOBILE') {
    chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'DISCONNECT'
    }, () => {
      cachedStatus.isConnected = false;
      sendResponse({ success: true });
    });
    return true;
  }

  if (message.type === 'SIMULATE_KEY') {
    dispatchToActiveTab(message.action);
    sendResponse({ success: true });
    return true;
  }
});
