import i18n, { addStrings } from '@/i18n';
import en from './locales/en.json';
import es from './locales/es.json';

// The Progress tab's strings load with its screen (a lazy chunk), so they don't weigh on the app's
// first load. Keys stay under `progress.*`; the parity check reads both files.
addStrings('en', { progress: en });
addStrings('es', { progress: es });

export default i18n;
