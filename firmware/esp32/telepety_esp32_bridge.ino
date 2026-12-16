#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WiFiManager.h>

const char* FIREBASE_URL = "https://telepety-demo-a82e7-default-rtdb.asia-southeast1.firebasedatabase.app";
const char* PORTAL_NAME  = "Telepety-Setup";

#define RXD2 16
#define TXD2 17
#define LED_PIN 2
#define BOOT_BTN 0

const unsigned long POLL_INTERVAL_MS = 150;
unsigned long lastPollTime = 0;
unsigned long bootHoldStart = 0;
char lastSentCmd = 'S';
bool firebaseVerified = false;

WiFiClientSecure secureClient;
HTTPClient http;
WiFiManager wm;
String cmdEndpoint;

void sendToUno(char cmd) {
  char unoCmd = cmd;
  if (cmd == 'L') unoCmd = 'R';
  else if (cmd == 'R') unoCmd = 'L';

  Serial2.write(unoCmd);
  Serial2.flush();
  digitalWrite(LED_PIN, (cmd == 'S') ? LOW : HIGH);
}

void openWiFiPortal() {
  sendToUno('S');
  lastSentCmd = 'S';
  firebaseVerified = false;
  digitalWrite(LED_PIN, HIGH);

  wm.setConfigPortalTimeout(180);
  if (!wm.startConfigPortal(PORTAL_NAME)) {
    delay(500);
    ESP.restart();
  }
  digitalWrite(LED_PIN, LOW);
}

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(BOOT_BTN, INPUT_PULLUP);
  digitalWrite(LED_PIN, LOW);

  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, RXD2, TXD2);
  delay(800);

  sendToUno('S');
  cmdEndpoint = String(FIREBASE_URL) + "/robot/cmd.json";
  secureClient.setInsecure();
  http.setReuse(true);
  http.setTimeout(1500);

  WiFi.mode(WIFI_STA);
  wm.setConnectTimeout(15);
  wm.setConfigPortalTimeout(180);

  digitalWrite(LED_PIN, HIGH);
  if (!wm.autoConnect(PORTAL_NAME)) {
    delay(500);
    ESP.restart();
  }
  digitalWrite(LED_PIN, LOW);
}

void loop() {
  if (digitalRead(BOOT_BTN) == LOW) {
    if (bootHoldStart == 0) bootHoldStart = millis();
    if (millis() - bootHoldStart >= 3000) {
      bootHoldStart = 0;
      openWiFiPortal();
      return;
    }
  } else {
    bootHoldStart = 0;
  }

  if (WiFi.status() != WL_CONNECTED) {
    if (lastSentCmd != 'S') {
      sendToUno('S');
      lastSentCmd = 'S';
    }
    firebaseVerified = false;
    openWiFiPortal();
    return;
  }

  if (millis() - lastPollTime < POLL_INTERVAL_MS) return;
  lastPollTime = millis();

  if (http.begin(secureClient, cmdEndpoint)) {
    int httpCode = http.GET();
    if (httpCode == HTTP_CODE_OK) {
      String payload = http.getString();
      payload.trim();
      payload.replace("\"", "");
      payload.toUpperCase();

      char cmd = (payload.length() > 0) ? payload.charAt(0) : 'S';
      firebaseVerified = true;

      if (cmd == 'F' || cmd == 'B' || cmd == 'L' || cmd == 'R') {
        sendToUno(cmd);
        lastSentCmd = cmd;
      } else if (lastSentCmd != 'S') {
        sendToUno('S');
        lastSentCmd = 'S';
      }
    }
    http.end();
  }
}
