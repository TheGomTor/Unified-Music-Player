import { Fold } from './Fold';
import { THEMES, setTheme, useThemeSetting } from '../ui/themes';

/** Settings › Look: tap a tile to switch the whole app's look at once. */
export function LookCard() {
  const s = useThemeSetting();
  const picked = THEMES.find((t) => t.id === s.theme)!;
  return (
    <Fold id="look" title="Look" status={picked.name + (s.auto ? ' · Daylight in light mode' : '')} defaultOpen={false}>
      <LookPicker />
      <p className="muted small">Every look takes its highlight colour from the playing song's cover, except Neon Aurora, which stays purple.</p>
    </Fold>
  );
}

/** The look tiles and the Automatic switch (Settings › Look and the setup assistant). */
export function LookPicker() {
  const s = useThemeSetting();
  const picked = THEMES.find((t) => t.id === s.theme)!;
  return (
    <>
      <div className="look-grid" role="radiogroup" aria-label="Look">
        {THEMES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={s.theme === t.id} className={`look-tile${s.theme === t.id ? ' on' : ''}`} onClick={() => setTheme({ theme: t.id })}>
            <span className="look-preview" style={{ background: t.preview.bg, color: t.preview.text, fontFamily: t.preview.font }}>
              <span className="look-aa">Aa</span>
              <span className="look-cover" style={{ borderRadius: Math.min(t.preview.radius, 999) }} />
              <span className="look-bar" style={{ background: t.preview.card, borderRadius: Math.min(t.preview.radius, 8) }} />
              <span className="look-bar short" style={{ background: t.preview.card, borderRadius: Math.min(t.preview.radius, 8) }} />
            </span>
            <span className="look-name">{t.name}</span>
            <span className="look-blurb">{t.blurb}</span>
          </button>
        ))}
      </div>
      <label className="look-auto">
        <span className="grow">
          <b>Automatic</b>
          <span className="muted small"> Use Daylight while the phone is in light mode, {s.theme === 'daylight' ? 'Daylight' : picked.name} in dark mode.</span>
        </span>
        <input type="checkbox" role="switch" aria-label="Automatic light and dark" checked={s.auto} onChange={(e) => setTheme({ auto: e.target.checked })} />
      </label>
    </>
  );
}
