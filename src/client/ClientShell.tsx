import { NavLink, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { UiGlyph, type UiGlyphName } from '@/ui/Glyph';

const TABS: { path: string; key: 'today' | 'week' | 'sessions' | 'me'; glyph: UiGlyphName }[] = [
  { path: '/today', key: 'today', glyph: 'today' },
  { path: '/week', key: 'week', glyph: 'week' },
  { path: '/sessions', key: 'sessions', glyph: 'sessions' },
  { path: '/me', key: 'me', glyph: 'me' },
];

/** The client app: one screen at a time above the bottom tabs Today · Week · Sessions · Me (brief §8). */
export function ClientShell() {
  const { t } = useTranslation();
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
