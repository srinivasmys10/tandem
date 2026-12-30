import { PlayerDeckGuide } from './player/PlayerDeckGuide';
import { PlayerDeckHands } from './player/PlayerDeckHands';
import { PlayerDeckTransport } from './player/PlayerDeckTransport';
import type {
  DeckGuideModel,
  DeckHandsModel,
  DeckTransportModel,
  PlayerDeckProps,
} from './player/playerDeckTypes';

export type { PlayerDeckProps } from './player/playerDeckTypes';

/**
 * Practise controls under the score: mode, hands, accompaniment previews,
 * tempo, bar range, guide layers and clean-pass progress.
 */
export function PlayerDeck({
  exercise,
  config,
  mode,
  reading,
  singleLine,
  running,
  focusMode,
  hands,
  progress,
  bpm,
  scalePercent,
  accompanyVolume,
  previewing,
  showFalling,
  showKeyboard,
  showFingerHints,
  needsHints,
  hasFingerOverrides,
  tempoLadder,
  noteNames,
  readingTap,
  onConfigChange,
  handleMode,
  handleHands,
  handleAccompany,
  handlePreview,
  handleTempo,
  handleClicks,
  handleLoop,
  handleFromBar,
  handleToBar,
}: PlayerDeckProps) {
  const handsModel: DeckHandsModel = {
    reading,
    mode,
    config,
    hands,
    running,
    accompanyVolume,
    previewing,
    scalePercent,
    onConfigChange,
    handleMode,
    handleHands,
    handleAccompany,
    handlePreview,
  };
  const transportModel: DeckTransportModel = {
    exercise,
    config,
    reading,
    running,
    focusMode,
    mode,
    bpm,
    scalePercent,
    tempoLadder,
    onConfigChange,
    handleTempo,
    handleLoop,
    handleFromBar,
    handleToBar,
  };
  const guideModel: DeckGuideModel = {
    exercise,
    config,
    reading,
    singleLine,
    focusMode,
    showFalling,
    showKeyboard,
    showFingerHints,
    needsHints,
    hasFingerOverrides,
    noteNames,
    readingTap,
    progress,
    onConfigChange,
    handleClicks,
  };

  return (
    <div className="deck" data-reading={reading ? 'true' : 'false'} aria-label="Practise controls">
      <PlayerDeckHands model={handsModel} />
      <PlayerDeckTransport model={transportModel} />
      <PlayerDeckGuide model={guideModel} />
    </div>
  );
}
