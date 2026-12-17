import i18n from '@/i18n';
import en from './locales/en.json';
import es from './locales/es.json';

// The coach's strings load with the coach chunk, so clients never download them. Their keys stay
// under `coach.*`; the parity check (scripts/checks/i18n-parity.ts) reads both files. Imported by
// CoachApp (the chunk's entry) and by InviteForm, which a unit test renders on its own; a test
// that renders another coach component alone imports this file too.
i18n.addResourceBundle('en', 'translation', { coach: en }, true, false);
i18n.addResourceBundle('es', 'translation', { coach: es }, true, false);

export default i18n;
