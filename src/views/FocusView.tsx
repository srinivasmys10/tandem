import { FocusRunning } from './focus/FocusRunning';
import { FocusSetup } from './focus/FocusSetup';
import { FocusSummary } from './focus/FocusSummary';
import type { FocusViewProps } from './focus/sessionModel';
import { useFocusSession } from './focus/useFocusSession';

export type { FocusViewProps } from './focus/sessionModel';

export function FocusView(props: FocusViewProps) {
  const focus = useFocusSession(props);

  if (focus.stage === 'setup') {
    return (
      <FocusSetup
        midiPhase={props.midiPhase}
        length={focus.length}
        setLength={focus.setLength}
        mainOverride={focus.mainOverride}
        setMainOverride={focus.setMainOverride}
        autoMainId={focus.autoMainId}
        unlockedExercises={focus.unlockedExercises}
        plan={focus.plan}
        progressState={focus.progressState}
        settings={focus.settings}
        startSession={focus.startSession}
        announcement={focus.announcement}
      />
    );
  }

  if (focus.stage === 'summary' && focus.summary) {
    return (
      <FocusSummary
        summary={focus.summary}
        onPlanAnother={focus.planAnother}
        announcement={focus.announcement}
      />
    );
  }

  if (!focus.session || !focus.currentBlock) return null;
  if (focus.stage !== 'running' && focus.stage !== 'break') return null;

  return (
    <FocusRunning
      stage={focus.stage}
      session={focus.session}
      block={focus.currentBlock}
      clock={focus.clock}
      progressState={focus.progressState}
      live={props.live}
      soundEnabled={props.soundEnabled}
      soundVolume={props.soundVolume}
      accompanyVolume={focus.settings.accompanyVolume}
      onSoundToggle={props.onSoundToggle}
      onSoundVolume={props.onSoundVolume}
      announcement={focus.announcement}
      onTogglePause={focus.togglePause}
      onSkipBlock={focus.skipBlock}
      onSkipBreak={focus.skipBreak}
      onEndSession={focus.endSession}
      onRunComplete={focus.handleRunComplete}
      onBlockConfigChange={focus.handleBlockConfigChange}
      onEngine={focus.handleEngine}
      onVirtualNoteOn={focus.handleVirtualNoteOn}
    />
  );
}
