/**
 * Lumeo - Popup Controller
 * Connects directly to the background service worker to display persistent pairing status
 * and control slides on whichever presentation tab is currently active.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const statusPill = document.getElementById('status-pill');
  const statusText = document.getElementById('status-text');
  const tabBanner = document.getElementById('tab-banner');
  const tabTitle = document.getElementById('tab-title');
  const tabIndicator = document.getElementById('tab-indicator');
  const protectedWarning = document.getElementById('protected-warning');
  const roomCodeDisplay = document.getElementById('room-code-display');
  const btnRefreshCode = document.getElementById('btn-refresh-code');
  const qrcodeContainer = document.getElementById('qrcode-container');
  const configToggle = document.getElementById('config-toggle');
  const configBody = document.getElementById('config-body');
  const configArrow = document.getElementById('config-arrow');
  const mobileUrlInput = document.getElementById('mobile-url-input');
  const btnSaveUrl = document.getElementById('btn-save-url');
  const btnTestPrev = document.getElementById('btn-test-prev');
  const btnTestNext = document.getElementById('btn-test-next');
  const btnTestPresent = document.getElementById('btn-test-present');
  const btnCopyLink = document.getElementById('btn-copy-link');
  const btnDisconnect = document.getElementById('btn-disconnect');
  const popupToast = document.getElementById('popup-toast');

  let currentRoomCode = '----';
  let qrCodeInstance = null;

  // Default Mobile Web Host
  const DEFAULT_HOST_URL = 'https://qunnix.com/lumeo/';
  const PREVIOUS_DEFAULT_HOST_URL = 'https://qunnix.com/slide_remote/';

  // 1. Load saved host URL or default
  const storageData = await chrome.storage.local.get(['mobileHostUrl']);
  let mobileHostUrl = storageData.mobileHostUrl;
  const isPreviousDefault = mobileHostUrl &&
    mobileHostUrl.replace(/\/+$/, '') === PREVIOUS_DEFAULT_HOST_URL.replace(/\/+$/, '');
  if (!mobileHostUrl || mobileHostUrl.includes('slide-remote.local') || isPreviousDefault) {
    mobileHostUrl = DEFAULT_HOST_URL;
    await chrome.storage.local.set({ mobileHostUrl: DEFAULT_HOST_URL });
  }
  mobileUrlInput.value = mobileHostUrl;

  // 2. Fetch Status from Background Service Worker
  function fetchStatus() {
    chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (response) => {
      if (chrome.runtime.lastError || !response) {
        setStatus('connecting', 'Connecting...');
        return;
      }

      // Update room code
      if (response.roomCode && response.roomCode !== currentRoomCode) {
        currentRoomCode = response.roomCode;
        roomCodeDisplay.textContent = currentRoomCode;
        renderQRCode();
      }

      // Update connection status
      if (response.isConnected) {
        setStatus('connected', 'Mobile Connected');
        btnDisconnect.classList.remove('hidden');
      } else if (response.hostReady) {
        setStatus('waiting', 'Waiting for Mobile');
        btnDisconnect.classList.add('hidden');
      } else if (response.hostError) {
        setStatus('disconnected', 'Host error: ' + response.hostError);
        btnDisconnect.classList.add('hidden');
      } else {
        setStatus('connecting', 'Starting remote host...');
        btnDisconnect.classList.add('hidden');
      }

      // Update active tab display
      const activeTab = response.activeTab;
      if (activeTab) {
        if (!activeTab.isControllable) {
          protectedWarning.classList.remove('hidden');
          tabTitle.textContent = 'Protected browser page (switch to slide tab)';
          tabIndicator.style.backgroundColor = 'var(--warning)';
          tabIndicator.style.boxShadow = '0 0 6px var(--warning)';
        } else {
          protectedWarning.classList.add('hidden');
          tabIndicator.style.backgroundColor = 'var(--success)';
          tabIndicator.style.boxShadow = '0 0 6px var(--success)';
          
          let title = activeTab.title || 'Active Webpage';
          if (title.length > 34) {
            title = title.substring(0, 32) + '...';
          }
          tabTitle.textContent = 'Active: ' + title;
        }
      }
    });
  }

  function setStatus(state, message) {
    statusPill.className = 'status-pill ' + state;
    statusText.textContent = message;
  }

  // 3. QR Code Generator
  function getMobilePairingUrl() {
    let baseUrl = mobileHostUrl.trim();
    if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
      baseUrl = 'https://' + baseUrl;
    }
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}room=${currentRoomCode}`;
  }

  function renderQRCode() {
    if (!currentRoomCode || currentRoomCode === '----') return;
    const url = getMobilePairingUrl();
    qrcodeContainer.innerHTML = '';
    try {
      qrCodeInstance = new QRCode(qrcodeContainer, {
        text: url,
        width: 140,
        height: 140,
        colorDark: '#0f172a',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
      });
    } catch (e) {
      console.error('Failed to render QR code:', e);
    }
  }

  // 4. Action Handlers
  btnRefreshCode.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'REFRESH_ROOM_CODE' }, (res) => {
      if (res && res.success) {
        currentRoomCode = res.roomCode;
        roomCodeDisplay.textContent = currentRoomCode;
        renderQRCode();
        showToast('New Room Code: ' + currentRoomCode);
      }
    });
  });

  btnTestPrev.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'SIMULATE_KEY', action: 'PREV' }, () => {
      showToast('Sent PREV to active tab');
    });
  });

  btnTestNext.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'SIMULATE_KEY', action: 'NEXT' }, () => {
      showToast('Sent NEXT to active tab');
    });
  });

  btnTestPresent.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'SIMULATE_KEY', action: 'PRESENT' }, () => {
      showToast('Toggled Fullscreen / Present');
    });
  });

  btnDisconnect.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'DISCONNECT_MOBILE' }, () => {
      setStatus('waiting', 'Waiting for Mobile');
      btnDisconnect.classList.add('hidden');
      showToast('Mobile remote disconnected');
    });
  });

  btnCopyLink.addEventListener('click', async () => {
    const url = getMobilePairingUrl();
    try {
      await navigator.clipboard.writeText(url);
      showToast('Pairing link copied to clipboard!');
    } catch (err) {
      showToast('Copy link: ' + url);
    }
  });

  // Config Accordion
  configToggle.addEventListener('click', () => {
    configBody.classList.toggle('hidden');
    configArrow.style.transform = configBody.classList.contains('hidden') ? 'rotate(0deg)' : 'rotate(180deg)';
  });

  btnSaveUrl.addEventListener('click', async () => {
    const val = mobileUrlInput.value.trim();
    if (val) {
      mobileHostUrl = val;
      await chrome.storage.local.set({ mobileHostUrl: val });
      renderQRCode();
      showToast('Mobile URL updated!');
    }
  });

  function showToast(msg) {
    popupToast.textContent = msg;
    popupToast.classList.add('show');
    setTimeout(() => {
      popupToast.classList.remove('show');
    }, 1800);
  }

  // Initial fetch and 1.5-second polling interval
  fetchStatus();
  const pollInterval = setInterval(fetchStatus, 1500);
  window.addEventListener('unload', () => clearInterval(pollInterval));
});
