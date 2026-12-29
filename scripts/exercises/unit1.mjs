// Unit 1 — Together. Both hands from the very first bar.
export const UNIT_1 = [
  {
    id: 'step-by-step',
    unit: 1,
    order: 1,
    title: 'Step by step',
    subtitle: 'Both hands climb and fall together in C position.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 60,
    tip: 'Keep both thumbs soft and let the hands move like one shadow.',
    left: `
      C3/5:1 D3/4:1 E3/3:1 F3/2:1 | G3/1:1 F3/2:1 E3/3:1 D3/4:1 |
      E3/3:1 F3/2:1 G3/1:1 F3/2:1 | G3/1:2 E3/3:2 |
      C3/5:1 D3/4:1 E3/3:1 F3/2:1 | G3/1:1 F3/2:1 E3/3:1 F3/2:1 |
      E3/3:1 D3/4:1 C3/5:1 D3/4:1 | C3/5:4
    `,
    right: `
      C4/1:1 D4/2:1 E4/3:1 F4/4:1 | G4/5:1 F4/4:1 E4/3:1 D4/2:1 |
      E4/3:1 F4/4:1 G4/5:1 F4/4:1 | G4/5:2 E4/3:2 |
      C4/1:1 D4/2:1 E4/3:1 F4/4:1 | G4/5:1 F4/4:1 E4/3:1 F4/4:1 |
      E4/3:1 D4/2:1 C4/1:1 D4/2:1 | C4/1:4
    `,
  },
  {
    id: 'rocking-fifths',
    unit: 1,
    order: 2,
    title: 'Rocking fifths',
    subtitle: 'A singing right hand over rocking left-hand fifths.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 66,
    tip: 'Let the left hand rock evenly while the right hand tells the tune.',
    left: `
      C3/5+G3/1:2 C3/5+G3/1:2 | F2/5+C3/1:2 F2/5+C3/1:2 |
      C3/5+G3/1:2 C3/5+G3/1:2 | G2/5+D3/1:2 G2/5+D3/1:2 |
      C3/5+G3/1:2 C3/5+G3/1:2 | F2/5+C3/1:2 F2/5+C3/1:2 |
      G2/5+D3/1:2 G2/5+D3/1:2 | C3/5+G3/1:4
    `,
    right: `
      E4/3:1 G4/5:1 G4/5:2 | F4/4:1 A4/5:1 A4/5:2 |
      G4/5:1 E4/3:1 E4/3:2 | D4/2:1 G4/5:1 G4/5:2 |
      E4/3:1 G4/5:1 G4/5:2 | F4/4:1 A4/5:1 A4/5:2 |
      G4/5:1 F4/4:1 D4/2:2 | E4/3:1 D4/2:1 C4/1:2
    `,
  },
  {
    id: 'long-and-short',
    unit: 1,
    order: 3,
    title: 'Long and short',
    subtitle: 'Half notes against whole-bar chords in F major.',
    key: 'F major',
    timeSignature: [4, 4],
    baseBpm: 60,
    tip: 'Count the long notes in your head while the other hand holds still.',
    left: `
      F2/5+C3/1:4 | Bb2/5+F3/1:4 | F2/5+C3/1:4 | C3/5+G3/1:4 |
      F2/5+C3/1:4 | Bb2/5+F3/1:4 | C3/5+G3/1:4 | F2/5+C3/1:4
    `,
    right: `
      F4/1:2 A4/3:2 | Bb4/4:1 A4/3:1 G4/2:2 |
      F4/1:1 G4/2:1 A4/3:2 | G4/2:2 C5/5:2 |
      F4/1:2 A4/3:1 C5/5:1 | Bb4/4:1 Bb4/4:1 A4/3:1 G4/2:1 |
      A4/3:1 G4/2:1 G4/2:2 | F4/1:4
    `,
  },
  {
    id: 'waltz-for-two',
    unit: 1,
    order: 4,
    title: 'Waltz for two',
    subtitle: 'A three-beat dance with a left-hand oom-pah-pah.',
    key: 'G major',
    timeSignature: [3, 4],
    baseBpm: 72,
    tip: 'Give beat one a little weight, then let beats two and three lift.',
    left: `
      G2/5:1 D3/2+G3/1:2 | C3/5:1 E3/2+G3/1:2 |
      G2/5:1 D3/2+G3/1:2 | D3/5:1 F#3/2+A3/1:2 |
      G2/5:1 D3/2+G3/1:2 | C3/5:1 E3/2+G3/1:2 |
      D3/5:1 F#3/2+A3/1:2 | G2/5:1 D3/2+G3/1:2
    `,
    right: `
      D5/5:2 B4/3:1 | C5/4:2 A4/2:1 |
      B4/3:2 G4/1:1 | A4/2:3 |
      B4/3:2 D5/5:1 | C5/4:2 A4/2:1 |
      A4/2:1 B4/3:1 A4/2:1 | G4/1:3
    `,
  },
];
