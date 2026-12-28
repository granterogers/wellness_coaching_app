import i18n, { addStrings } from '@/i18n';
import en from './locales/en.json';
import es from './locales/es.json';

// The calendar feed's strings load with its section (a lazy chunk of Me), so they don't weigh on
// the app's first load. Keys stay under `calendar.*`; the parity check reads both files.
addStrings('en', { calendar: en });
addStrings('es', { calendar: es });

export default i18n;
