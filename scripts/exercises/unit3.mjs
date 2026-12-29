// Unit 3 — With expression. Longer phrases, dotted rhythms, compound time and chorale chords.
export const UNIT_3 = [
  {
    id: 'aria',
    unit: 3,
    order: 1,
    title: 'Aria',
    subtitle: 'A lyrical twelve-bar melody with dotted rhythms and a lift up the keyboard.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 72,
    tip: 'Sing the long notes. When the right hand climbs in bar seven, let the left hand stay calm.',
    left: `
      C3/5+G3/1:2 C3/5+G3/1:2 | A2/5+E3/1:2 A2/5+E3/1:2 |
      F2/5+C3/1:2 F2/5+C3/1:2 | G2/5+D3/1:2 G2/5+D3/1:2 |
      C3/5+G3/1:2 C3/5+G3/1:2 | A2/5+E3/1:2 A2/5+E3/1:2 |
      D3/5+A3/1:2 D3/5+A3/1:2 | G2/5+D3/1:2 G2/5+D3/1:2 |
      F2/5+C3/1:2 F2/5+C3/1:2 | C3/5+G3/1:2 C3/5+G3/1:2 |
      G2/5+D3/1:2 G2/5+D3/1:2 | C3/5+G3/1:4
    `,
    right: `
      G4/1:1 A4/2:1 B4/3:1 C5/4:1 | D5/5:1.5 C5/4:0.5 A4/2:2 |
      A4/2:1 C5/4:1 A4/2:1 G4/1:1 | G4/1:1 A4/2:1 B4/3:1 D5/5:1 |
      C5/4:1.5 B4/3:0.5 A4/2:1 G4/1:1 | C5/4:1 B4/3:0.5 A4/2:0.5 A4/2:2 |
      D5/1:1 F5/3:1 E5/2:1 D5/1:1 | G5/5:1 E5/3:1 D5/1:2 |
      F5/4:1.5 E5/3:0.5 D5/2:1 C5/1:1 | C5/1:1 E5/3:1 G5/5:1.5 E5/3:0.5 |
      G5/5:1.5 F5/4:0.5 E5/3:1 D5/2:1 | C5/1:4
    `,
  },
  {
    id: 'siciliana',
    unit: 3,
    order: 2,
    title: 'Siciliana',
    subtitle: 'A rocking 6/8 melody over flowing left-hand broken chords.',
    key: 'A minor',
    timeSignature: [6, 8],
    baseBpm: 66,
    tip: 'Feel each bar in two big swaying beats, not six little ones.',
    left: `
      A2/5:0.5 E3/2:0.5 A3/1:0.5 E3/2:0.5 A3/1:0.5 E3/2:0.5 |
      D3/5:0.5 A3/2:0.5 D4/1:0.5 A3/2:0.5 D4/1:0.5 A3/2:0.5 |
      A2/5:0.5 E3/2:0.5 A3/1:0.5 E3/2:0.5 A3/1:0.5 E3/2:0.5 |
      E3/5:0.5 B3/2:0.5 E4/1:0.5 B3/2:0.5 E4/1:0.5 B3/2:0.5 |
      A2/5:0.5 E3/2:0.5 A3/1:0.5 E3/2:0.5 A3/1:0.5 E3/2:0.5 |
      D3/5:0.5 A3/2:0.5 D4/1:0.5 A3/2:0.5 D4/1:0.5 A3/2:0.5 |
      E3/5:0.5 B3/2:0.5 E4/1:0.5 B3/2:0.5 E4/1:0.5 B3/2:0.5 |
      A2/5:0.5 E3/2:0.5 A3/1:0.5 E3/2:0.5 A3/1:0.5 E3/2:0.5
    `,
    right: `
      A4/1:1 B4/2:0.5 C5/3:1 B4/2:0.5 | D5/4:1 C5/3:0.5 B4/2:1 A4/1:0.5 |
      C5/3:1 E5/5:0.5 D5/4:1 C5/3:0.5 | E5/5:1 D5/4:0.5 B4/2:1.5 |
      A4/1:1 B4/2:0.5 C5/3:1 B4/2:0.5 | D5/4:1 E5/5:0.5 D5/4:1 C5/3:0.5 |
      B4/2:1 E5/5:0.5 D5/4:1 B4/2:0.5 | C5/3:1 B4/2:0.5 A4/1:1.5
    `,
  },
  {
    id: 'menuet',
    unit: 3,
    order: 3,
    title: 'Menuet',
    subtitle: 'A stately three-beat dance in F major with a lifted second half.',
    key: 'F major',
    timeSignature: [3, 4],
    baseBpm: 92,
    tip: 'Keep the left-hand chords short and light so the melody can dance.',
    left: `
      F2/5:1 C3/2+F3/1:2 | F2/5:1 C3/2+F3/1:2 |
      Bb2/5:1 D3/2+F3/1:2 | F2/5:1 C3/2+F3/1:2 |
      C3/5:1 E3/2+G3/1:2 | F2/5:1 C3/2+F3/1:2 |
      Bb2/5:1 D3/2+F3/1:2 | C3/5:1 E3/2+G3/1:2 |
      F2/5:1 C3/2+F3/1:2 | D3/5:1 F3/2+A3/1:2 |
      C3/5:1 E3/2+G3/1:2 | F2/5:1 C3/2+F3/1:2
    `,
    right: `
      F4/1:1 A4/3:1 C5/5:1 | A4/3:1 C5/5:0.5 A4/3:0.5 F4/1:1 |
      Bb4/4:1 D5/5:0.5 C5/4:0.5 Bb4/4:1 | A4/3:1 F4/1:0.5 G4/2:0.5 A4/3:1 |
      G4/2:1 Bb4/4:0.5 A4/3:0.5 G4/2:1 | F4/1:1 A4/3:0.5 G4/2:0.5 F4/1:1 |
      Bb4/4:1 D5/5:0.5 C5/4:0.5 Bb4/4:1 | G4/2:1 C5/5:0.5 Bb4/4:0.5 G4/2:1 |
      C5/5:1 A4/3:0.5 F4/1:0.5 A4/3:1 | D5/5:1 C5/4:0.5 A4/3:0.5 F4/1:1 |
      G4/2:1 Bb4/4:0.5 A4/3:0.5 G4/2:1 | C5/5:1 A4/3:1 F4/1:1
    `,
  },
  {
    id: 'evening-chorale',
    unit: 3,
    order: 4,
    title: 'Evening chorale',
    subtitle: 'Right-hand thirds and sixths over a moving bass, like four voices around one table.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 66,
    tip: 'Play both notes of each pair together and evenly, as if two people were singing.',
    left: `
      C3/5:2 G3/1:2 | F2/5:2 C3/1:2 | C3/5:2 G3/1:2 | G2/5:2 D3/1:2 |
      A2/5:2 E3/1:2 | F2/5:2 C3/1:2 | C3/5:2 G3/1:2 | G2/5:2 D3/1:2 |
      F2/5:2 C3/1:2 | C3/5:2 G3/1:2 | G2/5:2 D3/1:2 | C3/5:4
    `,
    right: `
      E4/1+G4/3:2 E4/1+G4/3:2 | F4/1+A4/3:2 F4/1+A4/3:2 |
      E4/1+G4/3:2 E4/1+G4/3:2 | D4/1+G4/3:2 D4/1+B4/5:2 |
      E4/1+A4/4:2 E4/1+C5/5:2 | F4/1+A4/3:2 F4/1+A4/3:2 |
      E4/1+G4/3:2 E4/1+G4/3:2 | D4/1+G4/3:2 D4/1+B4/5:2 |
      F4/1+A4/3:2 F4/1+A4/3:2 | E4/1+G4/3:2 E4/1+G4/3:2 |
      D4/1+G4/3:2 D4/1+B4/5:2 | C4/1+E4/3:1 E4/1+G4/3:1 E4/1+C5/5:2
    `,
  },
];
