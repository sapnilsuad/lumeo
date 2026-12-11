/**
 * Lumeo - Content Script
 * Executes keyboard simulation on active presentation pages (Gamma, Canva, PowerPoint, Google Slides, etc.).
 * Pristine mode: zero UI overlays, zero performance impact.
 */

(function () {
  if (window.__UNIVERSAL_SLIDE_REMOTE_INITIALIZED__) return;
  window.__UNIVERSAL_SLIDE_REMOTE_INITIALIZED__ = true;

  console.log('[Lumeo] Content script active on:', window.location.hostname);

  let lastKeyTimestamp = 0;

  function simulateKey(keyName, keyCode, codeName, modifiers = {}) {
    const eventInit = {
      key: keyName,
      code: codeName,
      keyCode: keyCode,
      which: keyCode,
      charCode: 0,
      ctrlKey: Boolean(modifiers.ctrlKey),
      altKey: Boolean(modifiers.altKey),
      shiftKey: Boolean(modifiers.shiftKey),
      metaKey: Boolean(modifiers.metaKey),
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window
    };

    const keydownEvent = new KeyboardEvent('keydown', eventInit);
    const keyupEvent = new KeyboardEvent('keyup', eventInit);

    // Target the most relevant active or presentation element
    let target = document.activeElement;
    if (!target || target === document.body) {
      target = document.fullscreenElement ||
               document.querySelector('[role="region"], [role="main"], .presenting, .presentation, [data-slide]') ||
               document.body ||
               document.documentElement;
    }

    if (target) {
      target.dispatchEvent(keydownEvent);
      target.dispatchEvent(keyupEvent);
    }

    // Also dispatch on document and window to ensure top-level listeners catch the event
    if (target !== document) {
      document.dispatchEvent(keydownEvent);
      document.dispatchEvent(keyupEvent);
    }
    if (target !== window) {
      window.dispatchEvent(keydownEvent);
      window.dispatchEvent(keyupEvent);
    }
  }

  function triggerNextSlide() {
    simulateKey('ArrowRight', 39, 'ArrowRight');
  }

  function triggerPrevSlide() {
    simulateKey('ArrowLeft', 37, 'ArrowLeft');
  }

  function triggerPresentMode() {
    const host = window.location.hostname.toLowerCase();

    // 1. Canva: Ctrl + Alt + P
    if (host.includes('canva.com')) {
      simulateKey('p', 80, 'KeyP', { ctrlKey: true, altKey: true });
      return;
    }

    // 2. Google Slides: Ctrl + Enter / Cmd + Enter
    if (host.includes('docs.google.com')) {
      simulateKey('Enter', 13, 'Enter', { ctrlKey: true });
      return;
    }

    // 3. PowerPoint Online: F5
    if (host.includes('office.com') || host.includes('live.com') || host.includes('officeapps.live.com')) {
      simulateKey('F5', 116, 'F5');
      return;
    }

    // 4. Gamma & generic web presentations: 'f' key or toggle HTML5 fullscreen
    if (!document.fullscreenElement) {
      simulateKey('f', 70, 'KeyF');
      if (document.documentElement && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }

  // Listen for commands from the background service worker
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'SIMULATE_KEY') {
      const now = Date.now();
      if (now - lastKeyTimestamp < 120) {
        sendResponse({ success: true, debounced: true });
        return true;
      }
      lastKeyTimestamp = now;

      const action = (request.action || '').toUpperCase();
      if (action === 'NEXT') {
        triggerNextSlide();
      } else if (action === 'PREV' || action === 'PREVIOUS') {
        triggerPrevSlide();
      } else if (action === 'PRESENT' || action === 'FULLSCREEN') {
        triggerPresentMode();
      }

      sendResponse({ success: true, action: action });
      return true;
    }

    if (request.type === 'PING_TAB') {
      sendResponse({ success: true, host: window.location.hostname });
      return true;
    }
  });
})();
