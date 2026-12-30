import { useEffect, useMemo, useState } from 'react';
import { handShort } from '../../music/exercises';
import type {
  EnginePhase,
  EngineSnapshot,
  PracticeMode,
} from '../../practice/engine';
import { passNote } from '../playerDisplay';

/** Screen-reader announcements for phases and wait-mode prompts. */
export function usePlayerAnnouncement({
  phase,
  mode,
  reading,
  snapshot,
  activeGroup,
}: {
  phase: EnginePhase;
  mode: PracticeMode;
  reading: boolean;
  snapshot: EngineSnapshot;
  activeGroup: number;
}): string {
  const [announcement, setAnnouncement] = useState('');
  const { region, targets } = snapshot;

  const activeGroupNames = useMemo(() => {
    if (activeGroup < 0 || phase === 'idle' || phase === 'complete') return '';
    const group = region.groups[activeGroup];
    if (!group) return '';
    return group.notes
      .filter((note) => {
        const target = targets.find(
          (entry) => entry.beat === note.beat && entry.hand === note.hand && entry.midi === note.midi,
        );
        return target?.status === 'pending';
      })
      .map((note) => `${note.name}, ${handShort(note.hand).toLowerCase()} hand`)
      .join('; ');
  }, [activeGroup, phase, region, targets]);

  useEffect(() => {
    setAnnouncement(
      announcementForPhase({ phase, mode, reading, snapshot, activeGroup, activeGroupNames }),
    );
  }, [phase, mode, reading, snapshot, activeGroup, activeGroupNames]);

  return announcement;
}

function announcementForPhase({
  phase,
  mode,
  reading,
  snapshot,
  activeGroup,
  activeGroupNames,
}: {
  phase: EnginePhase;
  mode: PracticeMode;
  reading: boolean;
  snapshot: EngineSnapshot;
  activeGroup: number;
  activeGroupNames: string;
}): string {
  if (phase === 'countin') {
    return `Count-in, ${snapshot.countInBeats} beats.`;
  }
  if (phase === 'playing') {
    if (mode === 'step') {
      return activeGroupNames
        ? `Step ${activeGroup + 1} of ${snapshot.region.groups.length}. ${activeGroupNames}.`
        : `Step ${activeGroup + 1} of ${snapshot.region.groups.length}.`;
    }
    if (mode === 'wait') {
      return activeGroupNames
        ? `Pass ${snapshot.pass}. Now play: ${activeGroupNames}.`
        : `Pass ${snapshot.pass}.`;
    }
    if (reading) {
      return 'Reading run started. Keep with the beat and play each written note once.';
    }
    return `Pass ${snapshot.pass} started. Keep with the beat.`;
  }
  if (phase === 'settle') {
    return 'Nice. Get ready for the next notes.';
  }
  if (phase === 'complete' && snapshot.lastPass) {
    return reading
      ? `Reading run complete. ${passNote(snapshot.lastPass)}. ${snapshot.lastPass.clean ? 'Clean read.' : ''}`
      : `Pass complete. ${passNote(snapshot.lastPass)}. ${snapshot.lastPass.clean ? 'Clean pass.' : ''}`;
  }
  if (phase === 'idle') {
    return reading ? 'Ready to read.' : 'Ready.';
  }
  return '';
}
