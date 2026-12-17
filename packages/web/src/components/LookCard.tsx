import { Fold } from './Fold';
import { THEMES, setTheme, useEffectiveTheme, useThemeSetting } from '../ui/themes';
import { COLOR_PRESETS, LOOK_LOGO, logoColor, presetOf, setColors, useColors, type ColorId } from '../ui/colors';
import { Logo } from '../ui/Logo';
import { nativeAppIcon } from '../backend/native';

/** Settings › Look: tap a tile to switch the whole app's look at once. */
export function LookCard() {
  const s = useThemeSetting();
  const picked = THEMES.find((t) => t.id === s.theme)!;
  return (
    <Fold id="look" title="Look" status={picked.name + (s.auto ? ' · Daylight in light mode' : '')} defaultOpen={false}>
      <LookPicker />
      <ColorPickers />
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

function Swatches({ label, value, first, onPick }: { label: string; value: string; first: { id: string; name: string; from: string; to: string }; onPick: (id: string) => void }) {
  const all = [first, ...COLOR_PRESETS];
  return (
    <div className="swatch-row" role="radiogroup" aria-label={label}>
      {all.map((c) => (
        <button key={c.id} type="button" role="radio" aria-checked={value === c.id} aria-label={c.name} title={c.name}
          className={`swatch${value === c.id ? ' on' : ''}${c.id === first.id ? ' auto' : ''}`}
          style={{ background: `linear-gradient(135deg, ${c.from}, ${c.to})` }} onClick={() => onPick(c.id)} />
      ))}
    </div>
  );
}

/** Logo colour (app, start-up screen, optionally the home-screen icon) and accent colour. */
function ColorPickers() {
  const c = useColors();
  const look = useEffectiveTheme();
  const shown = presetOf(logoColor(c, look));
  const lookP = presetOf(LOOK_LOGO[look]);
  const logoName = c.logo === 'look' ? `Match the look (${lookP.name})` : presetOf(c.logo).name;
  const accentName = c.accent === 'cover' ? 'From the song\'s cover' : presetOf(c.accent).name;
  return (
    <div className="color-pickers">
      <div className="color-head"><Logo size={36} /><div><b>Logo colour</b><div className="muted small">{logoName}: the logo in the app and on the start-up screen</div></div></div>
      <Swatches label="Logo colour" value={c.logo} first={{ id: 'look', name: 'Match the look', from: lookP.from, to: lookP.to }} onPick={(id) => setColors({ logo: id as ColorId | 'look' })} />
      {nativeAppIcon && (
        <label className="look-auto">
          <span className="grow">
            <b>Home-screen icon too</b>
            <span className="muted small"> The app icon on your home screen takes the logo colour ({shown.name}). It changes when you leave the app; some phones remove the icon from the home screen when it changes, so you may need to add it again from the app drawer.</span>
          </span>
          <input type="checkbox" role="switch" aria-label="Home-screen icon too" checked={c.homeIcon} onChange={(e) => setColors({ homeIcon: e.target.checked })} />
        </label>
      )}
      <div className="color-head"><span className="accent-dot" /><div><b>Accent colour</b><div className="muted small">{accentName}: buttons, highlights and the Liked songs heart</div></div></div>
      <Swatches label="Accent colour" value={c.accent} first={{ id: 'cover', name: "From the song's cover", from: '#ff3d7f', to: '#3b82f6' }} onPick={(id) => setColors({ accent: id as ColorId | 'cover' })} />
      {c.accent === 'cover' && <p className="muted small">Every look takes its accent from the playing song's cover, except Neon Aurora, which stays purple.</p>}
    </div>
  );
}
