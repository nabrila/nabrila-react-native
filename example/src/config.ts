/**
 * Paste the `appKey` of your own app here (nbr_...). Create a free account at
 * https://nabrila.com/en/login, register the app and copy the key it shows once.
 * Without a real key the example does not start the SDK.
 */
export const APP_KEY = 'nbr_PASTE_YOUR_KEY';

/** Where reports go. Point it at a local server (`http://10.0.2.2:5173` on the Android emulator) to test. */
export const ENDPOINT = 'https://nabrila.com';

/** True once `APP_KEY` was replaced by a key from the dashboard. */
export const HAS_KEY = APP_KEY.startsWith('nbr_') && APP_KEY !== 'nbr_PASTE_YOUR_KEY';
