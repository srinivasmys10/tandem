import { useEffect, useState } from 'react';
import { ChartIcon, FocusIcon, KeyboardIcon, WaveIcon } from '../components/Icons';
import { parseViewHash, resolveViewHashChange } from '../lib/hashRoute';

export const VIEWS = [
  { id: 'live', no: '01', label: 'Live' },
  { id: 'practice', no: '02', label: 'Practise' },
  { id: 'focus', no: '03', label: 'Focus' },
  { id: 'progress', no: '04', label: 'Progress' },
] as const;

export type ViewId = (typeof VIEWS)[number]['id'];
const VIEW_IDS: readonly ViewId[] = VIEWS.map((view) => view.id);

function viewFromHash(): ViewId {
  return parseViewHash(window.location.hash, VIEW_IDS) ?? 'live';
}

export function useHashView(): ViewId {
  const [view, setView] = useState<ViewId>(() => viewFromHash());
  useEffect(() => {
    const onHashChange = () => {
      // Ignore in-page anchors (skip link, section jumps) so they never
      // masquerade as a route change back to Live.
      setView((current) => resolveViewHashChange(current, window.location.hash, VIEW_IDS));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  return view;
}

export function ViewIcon({ id, size = 22 }: { id: ViewId; size?: number }) {
  if (id === 'live') return <WaveIcon size={size} />;
  if (id === 'practice') return <KeyboardIcon size={size} />;
  if (id === 'focus') return <FocusIcon size={size} />;
  return <ChartIcon size={size} />;
}
