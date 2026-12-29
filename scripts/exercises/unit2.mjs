// Unit 2 — In motion. Eighth notes, five-finger patterns and echoing hands.
export const UNIT_2 = [
  {
    id: 'five-finger-walk',
    unit: 2,
    order: 1,
    title: 'Five-finger walk',
    subtitle: 'Running right-hand eighths over a steady left-hand fifth.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 80,
    tip: 'Keep the eighths light and even; the left hand is your clock.',
    left: `
      C3/5:1 G3/1:1 C3/5:1 G3/1:1 | C3/5:1 G3/1:1 C3/5:1 G3/1:1 |
      F2/5:1 C3/1:1 F2/5:1 C3/1:1 | G2/5:1 D3/1:1 G2/5:1 D3/1:1 |
      C3/5:1 G3/1:1 C3/5:1 G3/1:1 | F2/5:1 C3/1:1 F2/5:1 C3/1:1 |
      G2/5:1 D3/1:1 G2/5:1 D3/1:1 | C3/5:2 G3/1:2
    `,
    right: `
      C4/1:0.5 D4/2:0.5 E4/3:0.5 F4/4:0.5 G4/5:0.5 F4/4:0.5 E4/3:0.5 D4/2:0.5 |
      E4/3:0.5 D4/2:0.5 C4/1:0.5 D4/2:0.5 E4/3:0.5 F4/4:0.5 G4/5:0.5 E4/3:0.5 |
      F4/4:0.5 G4/5:0.5 G4/5:0.5 F4/4:0.5 E4/3:0.5 F4/4:0.5 G4/5:0.5 F4/4:0.5 |
      D4/2:0.5 E4/3:0.5 F4/4:0.5 G4/5:0.5 G4/5:0.5 F4/4:0.5 E4/3:0.5 D4/2:0.5 |
      C4/1:0.5 D4/2:0.5 E4/3:0.5 F4/4:0.5 G4/5:0.5 F4/4:0.5 E4/3:0.5 D4/2:0.5 |
      F4/4:0.5 G4/5:0.5 F4/4:0.5 E4/3:0.5 F4/4:0.5 G4/5:0.5 F4/4:0.5 E4/3:0.5 |
      D4/2:0.5 E4/3:0.5 D4/2:0.5 E4/3:0.5 F4/4:0.5 G4/5:0.5 F4/4:0.5 D4/2:0.5 |
      D4/2:0.5 E4/3:0.5 F4/4:0.5 G4/5:0.5 C4/1:2
    `,
  },
  {
    id: 'minor-shades',
    unit: 2,
    order: 2,
    title: 'Minor shades',
    subtitle: 'An A-minor melody with quick eighth-note pairs and a low left hand.',
    key: 'A minor',
    timeSignature: [4, 4],
    baseBpm: 76,
    tip: 'Lean into the first beat, then let the eighth notes glide downhill.',
    left: `
      A2/5+E3/1:2 A2/5+E3/1:2 | A2/5+E3/1:2 A2/5+E3/1:2 |
      D3/5+A3/1:2 D3/5+A3/1:2 | A2/5+E3/1:2 A2/5+E3/1:2 |
      F3/5+C4/1:2 F3/5+C4/1:2 | C3/5+G3/1:2 C3/5+G3/1:2 |
      E3/5+B3/1:2 E3/5+B3/1:2 | A2/5+E3/1:4
    `,
    right: `
      A4/1:1 B4/2:0.5 C5/3:0.5 B4/2:1 A4/1:1 | A4/1:2 C5/3:1 B4/2:1 |
      D5/4:1 C5/3:0.5 B4/2:0.5 A4/1:2 | B4/2:1 A4/1:1 C5/3:2 |
      A4/1:1 C5/3:1 D5/4:1 C5/3:1 | C5/3:1 B4/2:1 C5/3:1 E5/5:1 |
      E5/5:1 D5/4:1 B4/2:1 A4/1:1 | A4/1:4
    `,
  },
  {
    id: 'echo',
    unit: 2,
    order: 3,
    title: 'Echo',
    subtitle: 'The left hand follows the right hand one bar later, an octave below.',
    key: 'G major',
    timeSignature: [4, 4],
    baseBpm: 80,
    tip: 'Listen while you wait: the other hand is singing your last bar back to you.',
    left: `
      r:4 | G3/5:1 A3/4:1 B3/3:1 D4/1:1 |
      B3/3:1 A3/4:1 G3/5:2 | G3/5:1 B3/3:1 C4/2:1 B3/3:1 |
      A3/4:1 G3/5:1 A3/4:1 B3/3:1 | C4/2:1 B3/3:1 A3/4:1 G3/5:1 |
      A3/4:2 G3/5:2 | G3/5:4
    `,
    right: `
      G4/1:1 A4/2:1 B4/3:1 D5/5:1 | B4/3:1 A4/2:1 G4/1:2 |
      G4/1:1 B4/3:1 C5/4:1 B4/3:1 | A4/2:1 G4/1:1 A4/2:1 B4/3:1 |
      C5/4:1 B4/3:1 A4/2:1 G4/1:1 | A4/2:2 G4/1:2 |
      G4/1:4 | r:4
    `,
  },
  {
    id: 'skipping-stones',
    unit: 2,
    order: 4,
    title: 'Skipping stones',
    subtitle: 'Bouncing left-hand eighths under a skipping right-hand tune.',
    key: 'G major',
    timeSignature: [4, 4],
    baseBpm: 88,
    tip: 'Let the left hand bounce like a ball and keep the melody on top.',
    left: `
      G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 |
      G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 |
      C3/5:0.5 G3/1:0.5 C3/5:0.5 G3/1:0.5 C3/5:0.5 G3/1:0.5 C3/5:0.5 G3/1:0.5 |
      G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 |
      E3/5:0.5 B3/1:0.5 E3/5:0.5 B3/1:0.5 E3/5:0.5 B3/1:0.5 E3/5:0.5 B3/1:0.5 |
      C3/5:0.5 G3/1:0.5 C3/5:0.5 G3/1:0.5 C3/5:0.5 G3/1:0.5 C3/5:0.5 G3/1:0.5 |
      D3/5:0.5 A3/1:0.5 D3/5:0.5 A3/1:0.5 D3/5:0.5 A3/1:0.5 D3/5:0.5 A3/1:0.5 |
      G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5 G2/5:0.5 D3/1:0.5
    `,
    right: `
      D5/5:1 B4/3:1 G4/1:2 | B4/3:0.5 B4/3:0.5 A4/2:1 G4/1:2 |
      C5/4:1 B4/3:0.5 A4/2:0.5 G4/1:2 | A4/2:1 B4/3:0.5 A4/2:0.5 G4/1:2 |
      D5/5:1 B4/3:1 B4/3:2 | C5/4:1 B4/3:0.5 C5/4:0.5 D5/5:1 B4/3:1 |
      D5/5:1 A4/2:0.5 B4/3:0.5 A4/2:1 D5/5:1 | G4/1:4
    `,
  },
];
