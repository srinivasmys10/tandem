import { useCallback, useEffect, useMemo } from 'react';
import { MAX_TEMPO_SCALE } from '../music/exercises';
import { audioEngine } from '../audio/audioEngine';
import { isMastered } from '../state/progress';
import { RunResult } from './RunResult';
import { PlayerDeck } from './PlayerDeck';
import { formatBpm, phaseLabelFor, startAriaFor, startLabelFor } from './playerDisplay';
import { PlayerBar } from './player/PlayerBar';
import { PlayerScoreArea } from './player/PlayerScoreArea';
import { usePlayerActions } from './player/usePlayerActions';
import { usePlayerAnnouncement } from './player/usePlayerAnnouncement';
import { usePlayerEngine } from './player/usePlayerEngine';
import { usePlayerFingering } from './player/usePlayerFingering';
import { usePlayerPreview } from './player/usePlayerPreview';
import { useRhythmTapShortcut } from './player/useRhythmTapShortcut';
import type { ExercisePlayerProps } from './player/playerTypes';

export type { RunOutcome } from './RunResult';
export type { PlayerConfigPatch, PlayerController } from './player/playerTypes';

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

  useRhythmTapShortcut(
    reading && singleLine && snapshot.config.rhythmTap === true,
    engineRef,
  );

  const { fingerOverrides, hasFingerOverrides, needsHints, fingerHints } = usePlayerFingering(
    exercise,
    showFingerHints,
    reading,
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
      return activeGroup >= 0
        ? (region.groups[activeGroup]?.beat ?? region.fromBeat)
        : region.fromBeat;
    }
    return engineRef.current?.beatNow() ?? region.fromBeat;
  }, [activeGroup, mode, phase, region, targets, live, snapshot, engineRef]);

  const getBeat = useCallback(() => engineRef.current?.beatNow() ?? 0, [engineRef]);

  const announcement = usePlayerAnnouncement({
    phase,
    mode,
    reading,
    snapshot,
    activeGroup,
  });

  const {
    handleStartStop,
    handleTempo,
    handleTryFaster,
    handleFingerClick,
    handleMode,
    handleHands,
    handleLoop,
    handleAccompany,
    handleBarClick,
    handleLoopBars,
    handleFromBar,
    handleToBar,
    handleClicks,
  } = usePlayerActions({
    exercise,
    config,
    mode,
    reading,
    focusMode,
    running,
    hands: snapshot.config.hands,
    phase,
    fingerOverrides,
    engineRef,
    stopPreview,
    clearLadderTimer,
    setLadderNotice,
    startFromTop,
    onConfigChange,
  });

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
