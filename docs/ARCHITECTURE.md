# Telepety System Architecture

Telepety splits real-time media streaming from motor actuation: an onboard Android smartphone handles WebRTC video/audio, while an ESP32 and Arduino Uno handle chassis movement.

## System Diagram

```mermaid
flowchart LR
    Caller[Caller Browser or Phone] -->|WebRTC Video and Audio via STUN/TURN| PetPhone[Robot Phone - Android PWA]
    Caller -->|Signaling and D-Pad Commands| RTDB[(Firebase Realtime Database)]
    PetPhone -->|Pairing Code and Call Acceptance| RTDB
    RTDB -->|HTTPS GET /robot/cmd.json every 150ms| ESP32[ESP32 Dev Module]
    ESP32 -->|UART TX2 GPIO17 to D2 at 9600 baud| Uno[Arduino Uno]
    Uno -->|IN1-IN4 and PWM| L298N[L298N Motor Driver]
    L298N --> Motors[4WD DC Geared Motors]
```

## Layer Breakdown

### 1. Web App & Signaling (`src/`)
- **Stack:** Vite, Vanilla JS PWA, Firebase Authentication (Google Sign-In), Firebase Hosting.
- **Pairing Flow (Spark Plan):** The robot phone registers a 12-character pairing code under `/devices/{pairCode}` and listens on `/inboxByCode/{pairCode}`. No Cloud Functions are required.
- **Media Transport:** `src/call/session.js` sets up encrypted peer-to-peer WebRTC video/audio using Google STUN and Metered TURN relays for NAT traversal across mobile networks.
- **Drive Control:** Holding D-pad arrows writes single-character commands (`F`, `B`, `L`, `R`, `S`) to `/robot/cmd` and refreshes `/robot/commandAt`. Releasing a button, switching tabs, or ending the call forces `S` (stop).

### 2. Firebase Realtime Database Schema (`database.rules.json`)
- `/devices/{pairCode}`: Active robot presence mapped to owner UID (auto-cleaned via `onDisconnect`).
- `/inboxByCode/{pairCode}/{callId}`: Incoming call invite readable only by the paired robot owner.
- `/calls/{callId}`: Call status (`ringing`, `accepted`, `declined`, `ended`), SDP offer/answer, and ICE candidates.
- `/robot/activeCallId`: Locks driving authority to the caller of the accepted call.
- `/robot/cmd`: Readable by the ESP32 polling client; writable only by the active caller.

### 3. Hardware & Power Isolation (`firmware/`)
- **ESP32 (`firmware/esp32/`):** Uses `WiFiManager` (`Telepety-Setup` portal, hold `BOOT` for 3 seconds to switch Wi-Fi), polls `/robot/cmd.json` every 150 ms over HTTPS, and forwards movement bytes via `Serial2`.
- **Arduino Uno (`firmware/arduino_uno/`):** Receives single-byte commands on `D2` (`SoftwareSerial` at 9600 baud) and drives the L298N H-bridge.
- **Power Supply:** 2S 18650 Li-ion pack (7.4V–8.4V) powers L298N `12V` and Arduino Uno `5V` (via L298N 5V output); a separate 5V USB power bank powers the ESP32 to prevent Wi-Fi brownouts under motor load, with ESP32 `GND` tied to Arduino `GND`.

## Pin Mapping

| From | Pin | To | Pin | Purpose |
| --- | --- | --- | --- | --- |
| ESP32 | `TX2 (GPIO 17)` | Arduino Uno | `D2` | Serial command link (9600 baud) |
| ESP32 | `GND` | Arduino Uno | `GND` | Shared logic ground |
| 2S 18650 Pack | `+ / -` | L298N | `12V / GND` | Motor power supply |
| L298N | `5V / GND` | Arduino Uno | `5V / GND` | Regulated logic power for Uno |
