import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MAX_TEMPO_SCALE,
  handShort,
  type HandFilter,
} from '../music/exercises';
import type { EnginePhase, EngineSnapshot, PracticeMode } from '../practice/engine';
import { audioEngine } from '../audio/audioEngine';
import { needsFingerHints, suggestFingers } from '../music/fingering';
import { nextLadderTempo } from '../practice/ladder';
import {
  fingeringStore,
  getFingerOverrides,
  nextFingerValue,
  setFingerOverride,
} from '../state/fingering';
import { isMastered } from '../state/progress';
import { useStore } from '../state/store';
import { RunResult } from './RunResult';

export type { RunOutcome } from './RunResult';
export type { PlayerConfigPatch, PlayerController } from './player/playerTypes';
import { PlayerDeck } from './PlayerDeck';
import { formatBpm, passNote, phaseLabelFor, snapScale, startAriaFor, startLabelFor } from './playerDisplay';
import { PlayerBar } from './player/PlayerBar';
import { PlayerScoreArea } from './player/PlayerScoreArea';
import { usePlayerEngine } from './player/usePlayerEngine';
import { usePlayerPreview } from './player/usePlayerPreview';
import type { ExercisePlayerProps } from './player/playerTypes';

export function ExercisePlayer({
  exercise,
  config,
  onConfigChange,
  showKeyboard,
  showFalling,
  showFingerHints = true,
  onRunComplete,
  outcome,
  progress,
  pressed,
  onVirtualNoteOn,
  onVirtualNoteOff,
  onEngine,
  onGoToNext,
  nextExercise,
  startKeyLabel,
  autoStart = false,
  paused = false,
  focusMode = false,
  readingStaff,
  barHeat,
  accompanyVolume = 0.75,
  tempoLadder = false,
  noteNames = false,
  readingTap = false,
}: ExercisePlayerProps) {
  const {
    engineRef,
    snapshot,
    ladderNotice,
    setLadderNotice,
    clearLadderTimer,
    startFromTop,
  } = usePlayerEngine({
    exercise,
    config,
    paused,
    autoStart,
    tempoLadder,
    focusMode,
    onRunComplete,
    onEngine,
    onConfigChange,
  });

  // Apply the accompaniment/preview volume to the shared playback bus.
  useEffect(() => {
    audioEngine.setAccompanimentVolume(accompanyVolume);
  }, [accompanyVolume]);

  const { phase, region, targets, activeGroup, live, run, feedback } = snapshot;
  const mode = snapshot.config.mode;
  const reading = snapshot.config.reading === true;
  const singleLine = reading && readingStaff === 'single-line';
  const running = phase === 'countin' || phase === 'playing' || phase === 'settle';
  const smooth = phase === 'countin' || phase === 'playing';

  const { previewing, stopPreview, handlePreview } = usePlayerPreview({
    exercise,
    config,
    phase,
    running,
    region,
    engineRef,
  });

  const [announcement, setAnnouncement] = useState('');

  // Rhythm-tap reading drills: Space taps the current group. Captured before
  // the global shortcut handler so it never starts/stops the run.
  const rhythmTapActive = reading && singleLine && snapshot.config.rhythmTap === true;
  useEffect(() => {
    if (!rhythmTapActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return;
      const active = engineRef.current;
      const snap = active?.getSnapshot();
      const accepting =
        snap &&
        (snap.phase === 'playing' ||
          snap.phase === 'countin' ||
          (snap.phase === 'settle' && snap.pass > 1));
      if (!active || !accepting) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) active.tap();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [rhythmTapActive, engineRef]);

  const fingeringState = useStore(fingeringStore);
  const fingerOverrides = useMemo(
    () => getFingerOverrides(fingeringState, exercise.id),
    [fingeringState, exercise.id],
  );
  const hasFingerOverrides = Object.keys(fingerOverrides).length > 0;
  const needsHints = useMemo(() => needsFingerHints(exercise), [exercise]);
  const fingerHints = useMemo(
    () =>
      showFingerHints && !reading && (needsHints || hasFingerOverrides)
        ? suggestFingers(exercise, fingerOverrides)
        : null,
    [exercise, fingerOverrides, hasFingerOverrides, needsHints, reading, showFingerHints],
  );

  const playheadBeat = useMemo(() => {
    if (phase === 'idle') return region.groups[0]?.beat ?? region.fromBeat;
    if (phase === 'complete') return region.toBeat;
    if (mode === 'wait' && (phase === 'playing' || phase === 'settle')) {
      return activeGroup >= 0
        ? (region.groups[activeGroup]?.beat ?? region.toBeat)
        : region.toBeat;
    }
    if (phase === 'settle') {
      return activeGroup >= 0 ? (region.groups[activeGroup]?.beat ?? region.fromBeat) : region.fromBeat;
    }
    return engineRef.current?.beatNow() ?? region.fromBeat;
  }, [activeGroup, mode, phase, region, targets, live, snapshot, engineRef]);

  const getBeat = useCallback(() => engineRef.current?.beatNow() ?? 0, [engineRef]);

  // Screen-reader announcements for phases and wait-mode prompts.
  const activeGroupNames = useMemo(() => {
    if (activeGroup < 0 || phase === 'idle' || phase === 'complete') return '';
    const group = region.groups[activeGroup];
    if (!group) return '';
    return group.notes
      .filter((note) => {
        const target = targets.find((entry) => entry.beat === note.beat && entry.hand === note.hand && entry.midi === note.midi);
        return target?.status === 'pending';
      })
      .map((note) => `${note.name}, ${handShort(note.hand).toLowerCase()} hand`)
      .join('; ');
  }, [activeGroup, phase, region, targets]);

  useEffect(() => {
    setAnnouncement(announcementForPhase({ phase, mode, reading, snapshot, activeGroup, activeGroupNames }));
  }, [
    phase,
    mode,
    reading,
    snapshot,
    activeGroup,
    activeGroupNames,
    setAnnouncement,
  ]);

  // ── Actions ────────────────────────────────────────────────────────────

  const handleStartStop = () => {
    const active = engineRef.current;
    if (!active) return;
    const current = active.getSnapshot().phase;
    stopPreview();
    clearLadderTimer();
    setLadderNotice(null);
    if (current === 'idle' || current === 'complete') {
      startFromTop(active);
    } else {
      active.stop();
    }
  };

  const handleTempo = (scale: number) => {
    const next = snapScale(scale);
    clearLadderTimer();
    setLadderNotice(null);
    engineRef.current?.setTempoScale(next);
    onConfigChange({ tempoScale: next });
  };

  /** Result-slip "Try 5% faster": bump the tempo and start another run. */
  const handleTryFaster = () => {
    const active = engineRef.current;
    if (!active) return;
    const next = nextLadderTempo(config.tempoScale);
    if (next === null) return;
    clearLadderTimer();
    setLadderNotice(next);
    active.setTempoScale(next);
    onConfigChange({ tempoScale: next });
    startFromTop(active);
  };

  const handleFingerClick = (key: string) => {
    if (reading || focusMode) return;
    const currentPhase = engineRef.current?.getSnapshot().phase ?? phase;
    if (currentPhase !== 'idle' && currentPhase !== 'complete') return;
    setFingerOverride(exercise.id, key, nextFingerValue(fingerOverrides[key]));
  };

  const handleMode = (next: PracticeMode) => {
    if (next !== mode && !running) onConfigChange({ mode: next });
  };

  const handleHands = (next: HandFilter) => {
    if (next !== snapshot.config.hands && !running) onConfigChange({ hands: next });
  };

  const handleLoop = (next: boolean) => {
    if (!running) onConfigChange({ loop: next });
  };

  const handleAccompany = (next: boolean) => {
    const active = engineRef.current;
    if (active) active.setAccompany(next);
    onConfigChange({ accompany: next });
  };

  /** Click a bar on the score: loop it (wait/timed) or walk just that bar (step). */
  const handleBarClick = (bar: number) => {
    const active = engineRef.current;
    if (!active || reading || running) return;
    if (mode === 'step') {
      const patch = { fromBar: bar, toBar: bar };
      active.setConfig(patch);
      onConfigChange(patch);
      return;
    }
    const patch = { loop: true, fromBar: bar, toBar: bar };
    active.setConfig(patch);
    onConfigChange(patch);
    startFromTop(active);
  };

  /** Turn Repeat on for a weak bar range and start playing it straight away. */
  const handleLoopBars = (fromBar: number, toBar: number) => {
    const active = engineRef.current;
    if (!active) return;
    const patch = { loop: true, fromBar, toBar };
    active.setConfig(patch);
    onConfigChange(patch);
    startFromTop(active);
  };

  const handleFromBar = (value: number) => {
    onConfigChange({ fromBar: value, toBar: Math.max(value, config.toBar) });
  };

  const handleToBar = (value: number) => {
    onConfigChange({ toBar: value, fromBar: Math.min(value, config.fromBar) });
  };

  const handleClicks = (next: boolean) => {
    const active = engineRef.current;
    if (active) {
      if (active.getSnapshot().phase === 'idle' || active.getSnapshot().phase === 'complete') {
        active.setClick(next);
      }
    }
    onConfigChange({ click: next });
  };

  const scalePercent = Math.round(config.tempoScale * 100);
  const bpm = formatBpm(exercise.baseBpm * config.tempoScale);
  const displayScores = phase === 'complete' && run ? run.best : live;
  const outcomeForRun = outcome && run && outcome.run === run && phase === 'complete' ? outcome : null;
  const showGuide = reading ? showKeyboard : showFalling || showKeyboard;
  const phaseLabel = phaseLabelFor({
    paused,
    running,
    phase,
    reading,
    mode,
    activeGroup,
    groupCount: region.groups.length,
    pass: snapshot.pass,
    countInBeat: snapshot.countInBeat,
    countInBeats: snapshot.countInBeats,
    lastPass: snapshot.lastPass,
    runClean: run?.clean,
  });
  const startLabel = startLabelFor({ running, reading, phase, mode });
  const startAria = startAriaFor({ running, reading, phase, mode });

  return (
    <div
      className="player"
      data-phase={phase}
      data-mode={mode}
      data-reading={reading ? 'true' : 'false'}
      data-paused={paused ? 'true' : 'false'}
    >
      <PlayerBar
        running={running}
        reading={reading}
        mode={mode}
        phase={phase}
        phaseLabel={phaseLabel}
        startLabel={startLabel}
        startAria={startAria}
        startKeyLabel={startKeyLabel}
        region={region}
        bpm={bpm}
        activeGroup={activeGroup}
        exercise={exercise}
        displayScores={displayScores}
        barHeat={barHeat}
        onStartStop={handleStartStop}
      />

      {snapshot.notice && (
        <p className="player-notice" role="status">
          {snapshot.notice}
        </p>
      )}

      <PlayerScoreArea
        exercise={exercise}
        region={region}
        targets={targets}
        activeGroup={activeGroup}
        smooth={smooth}
        playheadBeat={playheadBeat}
        getBeat={getBeat}
        reading={reading}
        singleLine={singleLine}
        fingerHints={fingerHints}
        barHeat={barHeat}
        onBarClick={!reading && !focusMode && !running ? handleBarClick : undefined}
        noteNames={noteNames}
        fingerOverrides={fingerOverrides}
        onFingerClick={!reading && !focusMode && !running ? handleFingerClick : undefined}
        phase={phase}
        countInBeat={snapshot.countInBeat}
        feedback={feedback}
        showGuide={showGuide}
        showFalling={showFalling}
        showKeyboard={showKeyboard}
        mode={mode}
        engine={engineRef.current}
        pressed={pressed}
        onVirtualNoteOn={onVirtualNoteOn}
        onVirtualNoteOff={onVirtualNoteOff}
      />

      {phase === 'complete' && run && (
        <RunResult
          run={run}
          outcome={outcomeForRun}
          progress={progress}
          reading={reading}
          onAgain={() => {
            const active = engineRef.current;
            if (active) startFromTop(active);
          }}
          onTryFaster={
            !reading && run.clean && config.tempoScale < MAX_TEMPO_SCALE - 1e-9
              ? handleTryFaster
              : undefined
          }
          ladderNotice={ladderNotice}
          onNext={
            !focusMode &&
            onGoToNext &&
            nextExercise &&
            (reading || outcomeForRun?.unlockedId || isMastered(progress))
              ? () => onGoToNext(nextExercise.id)
              : undefined
          }
          onLoopBars={!reading && !focusMode ? handleLoopBars : undefined}
          showReview={!focusMode}
          nextExercise={nextExercise ?? null}
        />
      )}

      <PlayerDeck
        exercise={exercise}
        config={config}
        mode={mode}
        reading={reading}
        singleLine={singleLine}
        running={running}
        focusMode={focusMode}
        hands={snapshot.config.hands}
        progress={progress}
        bpm={bpm}
        scalePercent={scalePercent}
        accompanyVolume={accompanyVolume}
        previewing={previewing}
        showFalling={showFalling}
        showKeyboard={showKeyboard}
        showFingerHints={showFingerHints}
        needsHints={needsHints}
        hasFingerOverrides={hasFingerOverrides}
        tempoLadder={tempoLadder}
        noteNames={noteNames}
        readingTap={readingTap}
        onConfigChange={onConfigChange}
        handleMode={handleMode}
        handleHands={handleHands}
        handleAccompany={handleAccompany}
        handlePreview={handlePreview}
        handleTempo={handleTempo}
        handleClicks={handleClicks}
        handleLoop={handleLoop}
        handleFromBar={handleFromBar}
        handleToBar={handleToBar}
      />

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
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
      return activeGroupNames ? `Pass ${snapshot.pass}. Now play: ${activeGroupNames}.` : `Pass ${snapshot.pass}.`;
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
