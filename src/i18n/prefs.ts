/**
 * Where the app keeps this device's language and theme (src/app/preferences.ts writes it). A
 * device setting, not the person's data: signing out and deleting an account keep it, so sign-in
 * stays in the language and theme this device was using (DECISIONS 2026-12-28).
 */
export const PREFS_KEY = 'grw-prefs';
