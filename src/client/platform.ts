import { joinPlatform, type JoinPlatform } from '@/shared/join';

/** Running as the installed app (Home Screen or an installed PWA), not in a browser tab. */
export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || matchMedia('(display-mode: standalone)').matches;
}

/** iPhone or iPad in Safari, the installed app there, or anything else. */
export function detectPlatform(): JoinPlatform {
  return joinPlatform({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: isStandalone(),
  });
}
