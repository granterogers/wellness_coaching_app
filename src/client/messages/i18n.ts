import i18n, { addStrings } from '@/i18n';
import en from './locales/en.json';
import es from './locales/es.json';

// The Messages screen's strings load with it (a lazy chunk off Sessions), so they don't weigh on
// the app's first load. Keys stay under `messages.*`; the parity check reads both files.
addStrings('en', { messages: en });
addStrings('es', { messages: es });

export default i18n;
