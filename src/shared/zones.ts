// IANA time-zone names compared by what they mean, not how they're spelled. Browsers disagree on
// the spelling of a renamed zone: Chrome reports Asia/Calcutta where Safari and Firefox (and our
// profiles) say Asia/Kolkata. Pure, so the screens only render.

/**
 * Old spellings → today's IANA name. Renamed zones (the old name kept as a link) that a browser
 * still reports or lists, and UTC's many names. Every name on the right is in Postgres's tz
 * database (checked against `app.known_timezones` on 2026-12-28), so it can be saved.
 */
const RENAMED: Readonly<Record<string, string>> = {
  'Africa/Asmera': 'Africa/Asmara',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Coral_Harbour': 'America/Atikokan',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Fort_Wayne': 'America/Indiana/Indianapolis',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Ashkhabad': 'Asia/Ashgabat',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Dacca': 'Asia/Dhaka',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Macao': 'Asia/Macau',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Tel_Aviv': 'Asia/Jerusalem',
  'Asia/Thimbu': 'Asia/Thimphu',
  'Asia/Ujung_Pandang': 'Asia/Makassar',
  'Asia/Ulan_Bator': 'Asia/Ulaanbaatar',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Europe/Uzhgorod': 'Europe/Kyiv',
  'Europe/Zaporozhye': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
  'Etc/GMT': 'UTC',
  'Etc/GMT+0': 'UTC',
  'Etc/GMT-0': 'UTC',
  'Etc/GMT0': 'UTC',
  'Etc/Greenwich': 'UTC',
  'Etc/UCT': 'UTC',
  'Etc/Universal': 'UTC',
  'Etc/UTC': 'UTC',
  'Etc/Zulu': 'UTC',
  GMT: 'UTC',
  'GMT+0': 'UTC',
  'GMT-0': 'UTC',
  GMT0: 'UTC',
  Greenwich: 'UTC',
  UCT: 'UTC',
  Universal: 'UTC',
  Zulu: 'UTC',
};

/** Engine support worked out so far, by zone. */
const knownZones = new Map<string, boolean>();

/** Whether this engine knows a zone (an older one may not know Europe/Kyiv or Pacific/Kanton). */
function known(zone: string): boolean {
  const hit = knownZones.get(zone);
  if (hit !== undefined) return hit;
  let ok: boolean;
  try {
    ok = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone !== '';
  } catch {
    ok = false;
  }
  knownZones.set(zone, ok);
  return ok;
}

/** Answers already worked out: the zone list asks for hundreds of zones on each change. */
const cache = new Map<string, string>();

/**
 * The table's name for a zone, if it has one and this engine knows it. An engine with older data
 * than the table keeps the name it was given, which it can use.
 */
function renamed(zone: string): string | undefined {
  const target = RENAMED[zone];
  return target !== undefined && known(target) ? target : undefined;
}

/**
 * Today's name for a zone: Asia/Calcutta → Asia/Kolkata. The engine's own spelling is asked too
 * (it may know a link, such as a case difference, that the table doesn't), but only taken when it
 * leads to a name in the table, so an engine with older data never turns a new name into an old
 * one. A name the engine doesn't know comes back as it was, and so does an old name whose new one
 * the engine doesn't know yet.
 */
export function canonicalZone(zone: string): string {
  const hit = cache.get(zone);
  if (hit !== undefined) return hit;
  let answer = renamed(zone);
  if (answer === undefined) {
    try {
      const resolved = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
      answer = renamed(resolved) ?? zone;
    } catch {
      answer = zone;
    }
  }
  cache.set(zone, answer);
  return answer;
}

/** Forgets the answers worked out so far (tests that change what the engine knows). */
export function forgetZoneAnswers(): void {
  cache.clear();
  knownZones.clear();
}

/** The same zone under either spelling. */
export function sameZone(a: string, b: string): boolean {
  return canonicalZone(a) === canonicalZone(b);
}

/**
 * The zones to choose from, given the engine's own list: each once, by today's name, in order, with
 * `current` among them (where the engine can't list its zones, just `current`).
 */
export function zoneChoices(all: readonly string[], current: string): string[] {
  const now = canonicalZone(current);
  // The engine lists its zones under its own canonical names already: only the table can rename them.
  const zones = new Set(all.map((zone) => renamed(zone) ?? zone));
  zones.add(now);
  return [...zones].sort();
}
