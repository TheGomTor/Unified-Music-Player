import { GUIDES, GUIDE_FILES, type GuideId } from '../guides/guides';
import { Markdown } from '../ui/Markdown';
import { href } from '../ui/router';
import { PageHead } from './shared';
import { useAppData } from '../AppData';

/** A setup guide from docs/guides, bundled in the app. Back returns to where it was opened (usually Settings). */
export function GuidePage({ id }: { id: GuideId }) {
  const { toast } = useAppData();
  const source = GUIDES[id];
  const title = /^#\s+(.*)$/m.exec(source)?.[1] ?? 'Guide';
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(() => toast(`Copied: ${text.length > 40 ? text.slice(0, 40) + '…' : text}`), () => toast('Couldn\'t copy: press and hold to select it instead'));
  };
  return (
    <div className="page guide">
      <PageHead back={href.settings()} title={title} />
      <Markdown
        source={source}
        skipTitle
        options={{
          onCopy: copy,
          link: (to) => (GUIDE_FILES[to] ? href.guide(GUIDE_FILES[to]) : /^https:\/\//.test(to) ? to : null),
        }}
      />
      <p className="muted small">Tip: tap anything in a <span className="md-code static">box like this</span> to copy it.</p>
    </div>
  );
}
