# Lumeo — Own the spotlight

Lumeo turns a phone into a wireless remote for browser-based presentations. Pair a mobile device with the Chrome extension using a four-digit room code, then send previous, next, and fullscreen commands to the active presentation tab.

## Features

- Wireless previous-slide and next-slide controls
- Fullscreen or presentation mode command
- Four-digit room pairing with QR-code or manual connection
- Direct PeerJS/WebRTC communication
- Swipe left or right to navigate
- Haptic feedback, optional control sounds, and screen wake lock
- Active-tab tracking across supported presentation tabs
- Automatic reconnection and saved-room support
- Direct test controls in the extension popup
- Support for Gamma, Canva, Google Slides, Microsoft PowerPoint Online, and standard HTML presentations

## How it works

1. The Chrome extension starts a persistent Manifest V3 offscreen document.
2. The offscreen host registers a PeerJS ID derived from the generated room code.
3. The mobile web app connects to that room through PeerJS.
4. Commands are sent over a reliable WebRTC data channel.
5. The extension dispatches each command to the active browser tab through a content script.

## Project structure

```text
slide remote/
├── extension/
│   ├── manifest.json       Chrome Manifest V3 configuration
│   ├── background.js       Service worker and tab command routing
│   ├── offscreen.html/js   Persistent WebRTC host
│   ├── popup.html/css/js   Desktop extension interface
│   ├── content.js/css      Presentation-tab key simulation
│   ├── assets/             Extension artwork
│   ├── icons/              Chrome extension icons
│   └── libs/               Bundled QR and PeerJS libraries
├── web/
│   ├── index.html          Mobile controller interface
│   ├── style.css           Responsive interface styles
│   ├── app.js              WebRTC client and reconnection logic
│   ├── assets/             Mobile and download artwork
│   └── libs/               Bundled PeerJS library
├── logo.png
└── README.md
```

## Requirements

- Google Chrome or another Chromium browser with Manifest V3 extension support
- A phone or tablet with a modern mobile browser
- The computer and mobile device on a network that allows peer-to-peer or PeerJS signaling traffic
- Python 3 only when using the included local HTTP server; no Node.js dependencies or build step are required

## Installation

### 1. Load the Chrome extension

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Choose the `extension` folder in this project.
5. Pin **Lumeo** to the Chrome toolbar.

The extension appears as an unpacked extension and can be reloaded from the Extensions page after source changes.

### 2. Host the mobile web app

From the project root, run:

```powershell
python -m http.server 8000 --directory web
```

Open `http://<computer-ip>:8000` on the phone while both devices are connected to the same network. Replace `<computer-ip>` with the computer's local IPv4 address, such as `192.168.1.20`.

For remote access or permanent hosting, upload the contents of `web/` to a static host. HTTPS is recommended for mobile browser features and camera access.

### 3. Pair and present

1. Open a presentation in Chrome.
2. Open the Lumeo extension popup.
3. Scan the displayed QR code or open the mobile app and enter the four-digit room code.
4. Wait for the status to change to **Connected**.
5. Use the previous and next buttons, swipe left or right, or select **Full Screen Present**.

The extension tracks the active Chrome tab and ignores protected browser pages such as `chrome://` and `chrome-extension://` pages.

## Remote controls

| Control | Desktop popup | Mobile app |
| --- | --- | --- |
| Previous slide | **PREV** | Tap **PREVIOUS** or swipe right |
| Next slide | **NEXT** | Tap **NEXT SLIDE** or swipe left |
| Fullscreen | **Full Screen Present** | **Full Screen Present** |
| Disconnect | **Disconnect** | **Disconnect** |

## Popup configuration

The popup includes a **Mobile App URL** setting. Set it to the public or local URL that serves `web/` so generated QR codes and copied links open the correct controller. The setting is stored locally by the extension.

The QR-code route appends the room code and may also add an encoded room parameter. The mobile app accepts both direct room entry and room data from the link.

## Presentation compatibility

Lumeo sends Arrow Left and Arrow Right keyboard events to the active tab. It also uses presentation-specific handling for common applications.

- Gamma
- Canva
- Google Slides
- Microsoft PowerPoint Online
- Standard HTML presentations

If a page does not respond, open or reload the presentation tab and ensure it is active rather than a browser settings or extensions page.

## Troubleshooting

### The room host is not ready

Open the extension popup and wait for the room code to replace `----`. If the status reports a host error, reload the unpacked extension and open the presentation popup again.

### The phone cannot connect

- Confirm the room code is entered correctly.
- Confirm the computer extension is still loaded and its service worker/offscreen document is running.
- Use the computer's local IP address instead of `localhost` on the phone.
- Confirm both devices are on the same network or can reach the hosted web app.
- Check whether a VPN, guest Wi-Fi, or client-isolation setting blocks peer-to-peer traffic.

### Slides do not advance

- Select the presentation tab as the active tab.
- Reload the presentation tab after installing or reloading the extension.
- Avoid protected browser pages, PDF viewers, and sites where keyboard input cannot be simulated.
- Use the popup's **PREV** and **NEXT** test controls to verify extension dispatch.

### WebRTC connects but media remains blocked

The project currently uses public STUN servers and has no TURN server configured. Add TURN relay credentials to the PeerJS configuration in `extension/offscreen.js` and `web/app.js` if a restrictive NAT or firewall requires relaying.

## Privacy

Lumeo uses the room code only to establish a PeerJS/WebRTC session between the extension host and mobile controller. The project does not include an application backend or database. Presentation commands are sent directly through the data channel. Any host, signaling, TURN, analytics, or static-hosting service used by a deployment may receive normal network and connection metadata.

## Development notes

- There is no build pipeline or package installation step.
- PeerJS and QR-code libraries are bundled locally.
- The web app falls back to PeerJS 1.5.4 from unpkg.com only if the local PeerJS library cannot load.
- The extension uses Chrome storage for the room code and mobile app URL.
- The mobile app keeps the last room code and can attempt automatic reconnection after a reload or network interruption.
