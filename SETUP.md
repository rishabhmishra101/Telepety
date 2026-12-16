# Telepety two phone demo (Firebase Spark)

This browser app uses Firebase Authentication, Realtime Database and Firebase Hosting. It does not use Cloud Functions or require the Blaze billing plan.

## Firebase project settings

1. Enable **Google** under Authentication → Sign-in method.
2. Enable **Anonymous** under Authentication → Sign-in method if the ESP32 firmware will use Firebase anonymous authentication to read robot commands. Do not put a Firebase service account key in firmware or the web app.
3. Create a Realtime Database in the region you prefer. Keep the default rules locked until deployment.
4. Register a Firebase Web app and put its public web config in `.env.local`, using `.env.example` as the template. The web config is designed to be used in a browser; never put service account keys in this file.
5. Add the Firebase Hosting domain to Authentication → Settings → Authorized domains after the first deploy.

## Build and deploy on Spark

Install Node.js, pnpm and Firebase CLI, then run from this folder:

```sh
pnpm install
pnpm run build
firebase deploy --only hosting,database
```

Only Firebase Hosting and the Realtime Database rules are deployed. No billing plan change is needed. Before deployment, configure the Firebase web values in `.env.local`.

The included `database.rules.json` preserves the pairing and call permissions and adds `/robot/cmd`, `/robot/commandAt`, and `/robot/activeCallId`. A Telepety device claims the active call after accepting it; only that call's authenticated caller can send movement commands. An authenticated ESP32 can read the command, heartbeat timestamp, and active-call state. Deploy the rules with Hosting when ready; robot commands will be denied until these rules are published.

## Use the two phones

1. Open the deployed HTTPS link on the Telepety phone, sign in with its Google account, and select **Be Telepety**.
2. Share the 12-character pairing code shown on the pet screen directly with the caller. The code is a private invitation; don’t post it publicly. It is removed when the Telepety phone signs out.
3. On the caller phone, open the same link, sign in with a different Google account, select **Call Telepety**, enter the code and call.
4. Allow camera and microphone access when the browser asks. Keep Telepety open in the foreground while testing.

The pairing code replaces Gmail address lookup. Firebase Spark cannot run the callable backend that securely looks up an account by email, so callers use a high-entropy private code instead. Realtime Database rules let only the two signed-in participants read and signal a call. Google’s free STUN service is used by default. For phone-to-phone calls on restrictive mobile networks, configure Metered TURN by setting `VITE_METERED_APP` to the Metered app name and `VITE_METERED_TURN_API_KEY` to the API key shown for a TURN credential. The credential-scoped API key is designed for browser use; never put the account Secret Key in `.env.local` or browser code. The current free Metered tier includes 500 MB of TURN traffic each month and requires no credit card. Since the app is public, others who use it could consume that quota.

## Robot command connection

While a call is accepted, holding a direction sends `F` (forward), `B` (back), `L` (left), or `R` (right) to `/robot/cmd` and refreshes `/robot/commandAt` every 350 ms. Releasing the button, switching away from the tab, or ending the call sends `S` (stop). The Telepety device sets `/robot/activeCallId` on answer; the caller clears it when the call ends. The ESP32 firmware should stop if `/robot/activeCallId` becomes empty or `/robot/commandAt` is more than about one second old. The UNO should keep obstacle detection as a higher-priority stop condition.

The web project does not include ESP32 or UNO firmware. Configure the ESP32 to authenticate to Firebase, listen for `/robot/cmd`, `/robot/commandAt`, and `/robot/activeCallId`, then forward commands over serial. Keep the ESP32-to-UNO wiring within the boards' logic-voltage limits; these web changes do not alter hardware wiring.

## Prototype limits

The physical robot moves only after the ESP32 and UNO firmware are configured for this command contract. The app needs to remain open to receive calls; background ringing on phones requires a separate push notification setup and mobile testing.
