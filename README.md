# Telepety

An end-to-end 4WD telepresence pet robot combining a Progressive Web App (WebRTC video calling + expressive pet face) with an ESP32/Arduino Uno motor stack over Firebase Realtime Database.

- **Live Web App:** https://telepety-demo-a82e7.web.app
- **System Architecture:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- **Firebase & TURN Setup:** [`SETUP.md`](SETUP.md)

## Features
- **Two-Device Video Calling:** Google Sign-In, 12-character pairing codes, and WebRTC video/audio with STUN + Metered TURN.
- **Real-Time Remote Driving:** Press-and-hold D-pad (`F`, `B`, `L`, `R`, `S`) with automatic stop on release, tab switch, or call end.
- **Spark-Plan Architecture:** Runs entirely on Firebase Hosting, Authentication, and Realtime Database with zero Cloud Functions.
- **Phone-Based Wi-Fi Provisioning:** ESP32 uses `WiFiManager` (`Telepety-Setup`) to switch 2.4 GHz Wi-Fi networks without reflashing.

## Repository Structure
```text
Telepety/
├── docs/
│   └── ARCHITECTURE.md           # System diagram, Firebase schema, and wiring
├── firmware/
│   ├── esp32/                    # ESP32 Wi-Fi + Firebase polling bridge
│   └── arduino_uno/              # Arduino Uno L298N motor controller
├── public/                       # PWA manifest, icons, service worker
├── src/
│   ├── call/session.js           # WebRTC peer connection & Metered TURN
│   ├── firebase/client.js        # Firebase Auth + RTDB signaling & robot cmd
│   ├── ui/state-machine.js       # Screen state manager
│   ├── main.js                   # App UI, D-pad handlers, failsafes
│   └── styles.css                # Pet face and call UI styling
├── database.rules.json           # RTDB security rules
├── firebase.json                 # Firebase Hosting & DB config
└── .env.example                  # Required Vite environment variables
```

## Quick Start
1. Copy `.env.example` to `.env.local` and fill in your Firebase web settings (plus optional `VITE_METERED_APP` and `VITE_METERED_TURN_API_KEY`).
2. Install dependencies and build:
   ```bash
   npm install
   npm run build
   ```
3. Deploy Hosting and Database rules:
   ```bash
   npx firebase-tools deploy --only hosting,database
   ```
