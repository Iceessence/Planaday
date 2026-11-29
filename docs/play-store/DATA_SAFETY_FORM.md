# Google Play Console — Data Safety Questionnaire Guide

Use these exact responses in **Play Console → App content → Data safety** for `com.dayplana.planner`:

## Overview
- **Does your app collect or share any of the required user data types?**
  - **No** (for the offline Free/Pro app: user content stays locally on device or on the user's own self-hosted server; zero developer-operated collection servers; Google Play handles billing directly).
  - *Note*: If you later operate a **developer-hosted** cloud sync relay subscription, update this to **Yes** and declare encrypted in-transit user content + account deletion URL.
- **Is all of the user data collected by your app encrypted in transit?** Yes (HTTPS / TLS for Google Play Billing & remote endpoints).
- **Do you provide a way for users to request that their data is deleted?** Users control and delete 100% of local/self-hosted data directly on-device and on their own server.

## Permissions Justification (for Play Console Declarations)
| Permission | Justification |
|---|---|
| `POST_NOTIFICATIONS` | Timer, stopwatch chronometer, alarm, event, and chore reminders. |
| `SCHEDULE_EXACT_ALARM` | User-configured alarm clock and exact countdown timer alerts (core alarm/timer planner functionality). |
| `RECEIVE_BOOT_COMPLETED` | Restores scheduled alarms and timers after device reboot. |
| `CAMERA` | Optional document/receipt scanner and daily photo capture (user-initiated only). |
| `INTERNET` / `ACCESS_NETWORK_STATE` | Optional sync with user's self-hosted server, Home Assistant, weather, and Google Play Billing. |
| `VIBRATE` / `WAKE_LOCK` | Alarm ringing vibration and timely wake for user-set alarms. |
