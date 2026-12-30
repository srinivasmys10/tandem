import { useCallback, useEffect } from 'react';
import type { PlayerController } from '../../components/ExercisePlayer';
import {
  nextHands,
  snapTempo,
  updatePracticeSettings,
  type PracticeSettings,
} from '../../state/practiceSettings';
import type { ShortcutAction } from '../../state/shortcuts';

interface PracticeShortcutOptions {
  settingsRef: { readonly current: PracticeSettings };
  controllerRef: { readonly current: PlayerController | null };
  registerActions(actions: { trigger(action: ShortcutAction): boolean } | null): void;
}

/** Keyboard shortcuts act on the live settings and engine through refs. */
export function usePracticeShortcuts({
  settingsRef,
  controllerRef,
  registerActions,
}: PracticeShortcutOptions): void {
  const trigger = useCallback(
    (action: ShortcutAction): boolean => {
      const current = settingsRef.current;
      const controller = controllerRef.current;
      const phase = controller?.phase() ?? 'idle';
      const running = phase === 'countin' || phase === 'playing' || phase === 'settle';
      const reading = current.strand === 'reading';
      const patch = (value: Parameters<typeof updatePracticeSettings>[0]) =>
        updatePracticeSettings(value);

      switch (action) {
        case 'startStop': {
          if (!controller) return false;
          if (phase === 'idle' || phase === 'complete') controller.start();
          else controller.stop();
          return true;
        }
        case 'toggleWait': {
          if (running || reading) return false;
          patch({ mode: current.mode === 'wait' ? 'timed' : 'wait' });
          return true;
        }
        case 'toggleLoop': {
          if (running || reading) return false;
          patch({ loop: !current.loop });
          return true;
        }
        case 'toggleMetronome': {
          patch({ click: !current.click });
          return true;
        }
        case 'tempoDown':
        case 'tempoUp': {
          const next = snapTempo(current.tempoScale + (action === 'tempoUp' ? 0.05 : -0.05));
          if (Math.abs(next - current.tempoScale) < 1e-9) return true;
          controller?.setTempo(next);
          patch({ tempoScale: next });
          return true;
        }
        case 'cycleHands': {
          if (running || reading) return false;
          patch({ hands: nextHands(current.hands) });
          return true;
        }
        case 'toggleKeyboard': {
          patch({ keyboard: !current.keyboard });
          return true;
        }
        case 'toggleFalling': {
          if (reading) return false;
          patch({ falling: !current.falling });
          return true;
        }
        case 'stepBack':
        case 'stepForward': {
          // Arrows only belong to the player in Step through; elsewhere they
          // keep their normal scrolling behaviour.
          if (reading || current.mode !== 'step' || !controller) return false;
          controller.step(action === 'stepForward' ? 1 : -1);
          return true;
        }
      }
    },
    [controllerRef, settingsRef],
  );

  useEffect(() => {
    registerActions({ trigger });
    return () => registerActions(null);
  }, [registerActions, trigger]);
}
