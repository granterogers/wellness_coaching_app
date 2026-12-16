import { useEffect } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { rememberedAt, rememberPreferences } from '@/app/preferences';
import { UiGlyph, type UiGlyphName } from '@/ui/Glyph';
import { useMe } from './me/data';

const TABS: { path: string; key: 'today' | 'week' | 'sessions' | 'me'; glyph: UiGlyphName }[] = [
  { path: '/today', key: 'today', glyph: 'today' },
  { path: '/week', key: 'week', glyph: 'week' },
  { path: '/sessions', key: 'sessions', glyph: 'sessions' },
  { path: '/me', key: 'me', glyph: 'me' },
];

/** The client app: one screen at a time above the bottom tabs Today · Week · Sessions · Me (brief §8). */
export function ClientShell() {
  const { t } = useTranslation();
  usePreferences();
  return (
    <div className="client-shell">
      <div className="client-screen">
        <Outlet />
      </div>
      <nav className="tabbar" aria-label={t('tabs.label')}>
        {TABS.map((tab) => (
          <NavLink key={tab.key} to={tab.path} className="tab">
            <UiGlyph name={tab.glyph} />
            <span>{t(`tabs.${tab.key}`)}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

/** The client's language and theme, as saved on their account, on every screen (and this device). */
function usePreferences() {
  const { data, dataUpdatedAt } = useMe();
  const locale = data?.locale;
  const theme = data?.theme;
  useEffect(() => {
    // A copy older than this device's last choice (the one kept offline) changes nothing.
    if (locale && theme && dataUpdatedAt >= rememberedAt())
      rememberPreferences({ locale, theme }, dataUpdatedAt);
  }, [locale, theme, dataUpdatedAt]);
}
