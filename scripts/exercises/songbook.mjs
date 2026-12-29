// Songbook — 25 beginner-friendly two-hand arrangements, all open from the start.
// Units 4–6 sit outside the core curriculum; their track is "songbook".
// Every melody here is a public-domain tune, simplified for two hands.
export const SONGBOOK = [
  // ── Unit 4 · First tunes (Songbook 1) ────────────────────────────────────
  {
    id: 'twinkle-twinkle',
    track: 'songbook',
    unit: 4,
    order: 1,
    title: 'Twinkle, Twinkle, Little Star',
    subtitle: 'The classic first melody over steady left-hand chords.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 72,
    source: 'Traditional melody (“Ah! vous dirai-je, maman”)',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'Keep the quarter notes even and let the held notes ring for their full value.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | F2+C3:2 F2+C3:2 | C3+G3:2 C3+G3:2 |
      F2+C3:2 F2+C3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | G2+D3:2 G2+D3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | F2+C3:2 F2+C3:2 | C3+G3:2 C3+G3:2
    `,
    right: `
      C4:1 C4:1 G4:1 G4:1 | A4:1 A4:1 G4:2 | F4:1 F4:1 E4:1 E4:1 | D4:1 D4:1 C4:2 |
      G4:1 G4:1 F4:1 F4:1 | E4:1 E4:1 D4:2 | G4:1 G4:1 F4:1 F4:1 | E4:1 E4:1 D4:2 |
      C4:1 C4:1 G4:1 G4:1 | A4:1 A4:1 G4:2 | F4:1 F4:1 E4:1 E4:1 | D4:1 D4:1 C4:2
    `,
  },
  {
    id: 'ode-to-joy',
    track: 'songbook',
    unit: 4,
    order: 2,
    title: 'Ode to Joy',
    subtitle: 'Beethoven’s tune in a warm chord-and-melody setting.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 76,
    source: 'Theme from Symphony No. 9',
    composer: 'Ludwig van Beethoven',
    license: 'Public domain',
    tip: 'Count the dotted-quarter plus eighth pair in bars 4 and 8 as one smooth long-short step.',
    left: `
      C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 |
      C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 C3+G3:2
    `,
    right: `
      E4:1 E4:1 F4:1 G4:1 | G4:1 F4:1 E4:1 D4:1 | C4:1 C4:1 D4:1 E4:1 | E4:1.5 D4:0.5 D4:2 |
      E4:1 E4:1 F4:1 G4:1 | G4:1 F4:1 E4:1 D4:1 | C4:1 C4:1 D4:1 E4:1 | D4:1.5 C4:0.5 C4:2
    `,
  },
  {
    id: 'mary-had-a-little-lamb',
    track: 'songbook',
    unit: 4,
    order: 3,
    title: 'Mary Had a Little Lamb',
    subtitle: 'A gentle repeated-note tune with one chord per half bar.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 80,
    source: 'Traditional nursery rhyme',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'Notice the repeated notes: play each one again rather than holding through the group.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:2 C3+G3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:4
    `,
    right: `
      E4:1 D4:1 C4:1 D4:1 | E4:1 E4:1 E4:2 | D4:1 D4:1 D4:2 | E4:1 G4:1 G4:2 |
      E4:1 D4:1 C4:1 D4:1 | E4:1 E4:1 E4:1 E4:1 | D4:1 D4:1 E4:1 D4:1 | C4:4
    `,
  },
  {
    id: 'au-clair-de-la-lune',
    track: 'songbook',
    unit: 4,
    order: 4,
    title: 'Au clair de la lune',
    subtitle: 'A French lullaby that steps down into the left-hand register.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 72,
    source: 'Traditional French folk song',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'In the middle phrase, let the right hand move below middle C without lifting the left chord.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 |
      D3+A3:2 D3+A3:2 | F2+C3:2 F2+C3:2 | G2+D3:2 G2+D3:2 | G2+D3:2 G2+D3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2
    `,
    right: `
      C4:1 C4:1 C4:1 D4:1 | E4:2 D4:2 | C4:1 E4:1 D4:1 D4:1 | C4:4 |
      D4:1 D4:1 D4:1 D4:1 | A3:2 A3:2 | D4:1 C4:1 B3:1 A3:1 | G3:4 |
      C4:1 C4:1 C4:1 D4:1 | E4:2 D4:2 | C4:1 E4:1 D4:1 D4:1 | C4:4
    `,
  },
  {
    id: 'lightly-row',
    track: 'songbook',
    unit: 4,
    order: 5,
    title: 'Lightly Row',
    subtitle: 'Short phrases that rise and fall over simple C and G chords.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 80,
    source: 'Traditional German folk song',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'Leave a little space before each two-beat held note so the phrase breathes.',
    left: `
      C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 |
      C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:2 C3+G3:2 | C3+G3:4
    `,
    right: `
      G4:1 E4:1 E4:2 | F4:1 D4:1 D4:2 | C4:1 D4:1 E4:1 F4:1 | G4:1 G4:1 G4:2 |
      G4:1 E4:1 E4:2 | F4:1 D4:1 D4:2 | C4:1 E4:1 G4:1 G4:1 | C4:4
    `,
  },
  {
    id: 'london-bridge',
    track: 'songbook',
    unit: 4,
    order: 6,
    title: 'London Bridge Is Falling Down',
    subtitle: 'A bouncy 2/4 nursery rhyme in almost all eighth notes.',
    key: 'C major',
    timeSignature: [2, 4],
    baseBpm: 84,
    source: 'Traditional English nursery rhyme',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'Keep the eighth notes light and let the longer notes at the end of each bar land softly.',
    left: `
      C3+G3:2 | C3+G3:2 | G2+D3:2 | C3+G3:2 | C3+G3:2 | C3+G3:2 | G2+D3:2 | C3+G3:2
    `,
    right: `
      G4:0.5 A4:0.5 G4:0.5 F4:0.5 | E4:0.5 F4:0.5 G4:1 | D4:0.5 E4:0.5 F4:1 | E4:0.5 F4:0.5 G4:1 |
      G4:0.5 A4:0.5 G4:0.5 F4:0.5 | E4:0.5 F4:0.5 G4:1 | D4:0.5 G4:1.5 | E4:0.5 C4:1.5
    `,
  },
  {
    id: 'jingle-bells',
    track: 'songbook',
    unit: 4,
    order: 7,
    title: 'Jingle Bells',
    subtitle: 'The chorus in C major, with a bright right-hand tune above simple chords.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 88,
    source: 'Chorus of “Jingle Bells” (1857)',
    composer: 'James Lord Pierpont',
    license: 'Public domain',
    tip: 'The first two bars are the same call twice; try to make the second answer just as clear.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 |
      F2+C3:2 F2+C3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | G2+D3:2 G2+D3:2 |
      G2+D3:2 G2+D3:2 | C3+G3:4
    `,
    right: `
      E4:1 E4:1 E4:2 | E4:1 E4:1 E4:2 | E4:1 G4:1 C5:1 D5:1 | E5:4 |
      F5:1 F5:1 F5:1 F5:1 | F5:1 E5:1 E5:1 E5:1 | E5:1 D5:1 D5:1 E5:1 | D5:2 G4:2 |
      G4:1 G4:1 F4:1 D4:1 | C4:4
    `,
  },
  {
    id: 'frere-jacques',
    track: 'songbook',
    unit: 4,
    order: 8,
    title: 'Frère Jacques',
    subtitle: 'A round you can play as a two-hand piece, with a low G at the end.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 80,
    source: 'Traditional French round',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'In the last two bars the right hand drops to G below middle C; keep the left chord light beside it.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+E3:4 | C3+E3:4
    `,
    right: `
      C4:1 D4:1 E4:1 C4:1 | C4:1 D4:1 E4:1 C4:1 | E4:1 F4:1 G4:2 | E4:1 F4:1 G4:2 |
      G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:1 C4:1 | G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:1 C4:1 |
      C4:1 G3:1 C4:2 | C4:1 G3:1 C4:2
    `,
  },

  // ── Unit 5 · Folk & dance (Songbook 2) ──────────────────────────────────
  {
    id: 'auld-lang-syne',
    track: 'songbook',
    unit: 5,
    order: 1,
    title: 'Auld Lang Syne',
    subtitle: 'A slow Scottish farewell in F major, with a gentle lift at the end.',
    key: 'F major',
    timeSignature: [4, 4],
    baseBpm: 72,
    source: 'Traditional Scottish tune',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'Keep the left-hand B♭ chords soft; they give the tune its warm F-major colour.',
    left: `
      F2+C3:2 F2+C3:2 | C3+Bb3:2 C3+Bb3:2 | F2+C3:2 F2+C3:2 | Bb2+F3:2 Bb2+F3:2 |
      F2+C3:2 F2+C3:2 | C3+Bb3:2 C3+Bb3:2 | Bb2+F3:2 Bb2+F3:2 | F2+C3:4
    `,
    right: `
      F4:1 F4:1 F4:1 A4:1 | G4:1 F4:1 G4:1 A4:1 | F4:1 F4:1 A4:1 C5:1 | D5:2 C5:2 |
      C5:1 A4:1 A4:1 F4:1 | G4:1 F4:1 G4:1 A4:1 | F4:1 D4:1 D4:1 C4:1 | F4:4
    `,
  },
  {
    id: 'amazing-grace',
    track: 'songbook',
    unit: 5,
    order: 2,
    title: 'Amazing Grace',
    subtitle: 'The five-note hymn tune in a slow three-beat lilt.',
    key: 'C major',
    timeSignature: [3, 4],
    baseBpm: 66,
    source: '“New Britain” tune (1835)',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'Let the left hand’s beat-one bass note lead, then place the chord lightly on beats two and three.',
    left: `
      C3:1 C3+G3:2 | C3:1 C3+G3:2 | C3:1 C3+G3:2 | F2:1 F2+C3:2 |
      C3:1 C3+G3:2 | C3:1 C3+G3:2 | G2:1 G2+D3:2 | C3:1 C3+G3:2 |
      C3:1 C3+G3:2 | C3:1 C3+G3:2 | F2:1 F2+C3:2 | C3:1 C3+G3:2
    `,
    right: `
      G3:1 C4:2 | E4:1 C4:1 E4:1 | D4:2 C4:1 | A3:2 G3:1 |
      G3:1 C4:2 | E4:1 C4:1 E4:1 | D4:2 G4:1 | G4:3 |
      E4:1 G4:1 E4:1 | G4:1 E4:1 C4:1 | A3:1 C4:1 A3:1 | C4:3
    `,
  },
  {
    id: 'oh-susanna',
    track: 'songbook',
    unit: 5,
    order: 3,
    title: 'Oh! Susanna',
    subtitle: 'Stephen Foster’s bouncing tune with a simple left-hand pulse.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 96,
    source: '“Oh! Susanna” (1848)',
    composer: 'Stephen Foster',
    license: 'Public domain',
    tip: 'Keep the quarter notes lively but even, and leave the held ending calm.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:4
    `,
    right: `
      C4:1 D4:1 E4:1 G4:1 | G4:1 A4:1 G4:1 E4:1 | C4:1 D4:1 E4:1 E4:1 | D4:2 C4:2 |
      C4:1 D4:1 E4:1 G4:1 | G4:1 A4:1 G4:1 E4:1 | C4:1 D4:1 E4:1 D4:1 | C4:4
    `,
  },
  {
    id: 'camptown-races',
    track: 'songbook',
    unit: 5,
    order: 4,
    title: 'Camptown Races',
    subtitle: 'A cheerful Stephen Foster melody that ends each phrase on a long note.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 92,
    source: '“Camptown Races” (1850)',
    composer: 'Stephen Foster',
    license: 'Public domain',
    tip: 'Hold the whole notes in bars 4 and 8 for all four beats while the left hand keeps moving.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:4
    `,
    right: `
      G4:1 G4:1 E4:1 G4:1 | A4:1 G4:1 E4:2 | E4:1 D4:1 E4:1 G4:1 | D4:4 |
      G4:1 G4:1 E4:1 G4:1 | A4:1 G4:1 E4:1 C5:1 | D4:1 D4:1 E4:1 D4:1 | C4:4
    `,
  },
  {
    id: 'oh-my-darling-clementine',
    track: 'songbook',
    unit: 5,
    order: 5,
    title: 'Oh My Darling, Clementine',
    subtitle: 'A gentle waltz from 1884 with a singable right-hand line.',
    key: 'C major',
    timeSignature: [3, 4],
    baseBpm: 72,
    source: '“Oh My Darling, Clementine” (1884)',
    composer: 'Percy Montrose',
    license: 'Public domain',
    tip: 'Feel the three beats as one swaying bar; the chord arrives on beat two.',
    left: `
      C3:1 C3+G3:2 | C3:1 C3+G3:2 | C3:1 C3+G3:2 | F2:1 F2+C3:2 |
      G2:1 G2+D3:2 | F2:1 F2+C3:2 | G2:1 G2+D3:2 | C3:1 C3+G3:2
    `,
    right: `
      C4:1 C4:1 C4:1 | G4:1 E4:2 | C4:1 C4:1 E4:1 | G4:1 F4:1 E4:1 |
      D4:1 D4:1 E4:1 | F4:1 F4:1 E4:1 | D4:1 E4:1 C4:1 | C4:3
    `,
  },
  {
    id: 'row-row-row-your-boat',
    track: 'songbook',
    unit: 5,
    order: 6,
    title: 'Row, Row, Row Your Boat',
    subtitle: 'A rolling 6/8 round with a rocking left hand.',
    key: 'C major',
    timeSignature: [6, 8],
    baseBpm: 66,
    source: 'Traditional camp song',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'Count two big dotted-quarter pulses per bar and let the left-hand chord answer the bass.',
    left: `
      C3:1.5 E3+G3:1.5 | C3:1.5 E3+G3:1.5 | C3:1.5 E3+G3:1.5 | C3:1.5 E3+G3:1.5 |
      C3:1.5 E3+G3:1.5 | C3:1.5 E3+G3:1.5 | C3:1.5 E3+G3:1.5 | C3:1.5 E3+G3:1.5 |
      C3:1.5 E3+G3:1.5 | C3:1.5 E3+G3:1.5
    `,
    right: `
      C4:0.5 C4:0.5 C4:1 D4:0.5 E4:0.5 | E4:0.5 D4:0.5 E4:0.5 F4:0.5 G4:1 |
      C5:0.5 C5:0.5 C5:0.5 G4:0.5 G4:0.5 G4:0.5 | E4:0.5 E4:0.5 E4:0.5 C4:0.5 C4:0.5 C4:0.5 |
      G4:0.5 F4:0.5 E4:0.5 D4:0.5 C4:1 |
      C4:0.5 C4:0.5 C4:1 D4:0.5 E4:0.5 | E4:0.5 D4:0.5 E4:0.5 F4:0.5 G4:1 |
      C5:0.5 C5:0.5 C5:0.5 G4:0.5 G4:0.5 G4:0.5 | E4:0.5 E4:0.5 E4:0.5 C4:0.5 C4:0.5 C4:0.5 |
      G4:0.5 F4:0.5 E4:0.5 D4:0.5 C4:1
    `,
  },
  {
    id: 'scarborough-fair',
    track: 'songbook',
    unit: 5,
    order: 7,
    title: 'Scarborough Fair',
    subtitle: 'An old English ballad in a minor mode with one bright F♯.',
    key: 'A minor',
    timeSignature: [3, 4],
    baseBpm: 66,
    source: 'Traditional English ballad',
    composer: 'Traditional',
    license: 'Public domain',
    tip: 'Listen for the F♯ in bar 4 — it is the one note that gives this tune its olden colour.',
    left: `
      A2:1 A2+E3:2 | A2:1 A2+E3:2 | G2:1 G2+D3:2 | D3:1 D3+A3:2 |
      A2:1 A2+E3:2 | A2:1 A2+E3:2 | G2:1 G2+D3:2 | A2+E3:3
    `,
    right: `
      A4:1 A4:1 E4:1 | E4:1 B4:1 C5:1 | B4:1 A4:1 G4:1 | E4:1 F#4:1 E4:1 |
      A4:1 A4:1 E4:1 | E4:1 B4:1 C5:1 | B4:1 A4:2 | A4:3
    `,
  },
  {
    id: 'blue-danube',
    track: 'songbook',
    unit: 5,
    order: 8,
    title: 'The Blue Danube',
    subtitle: 'The famous waltz theme, simplified into a gentle three-beat dance.',
    key: 'C major',
    timeSignature: [3, 4],
    baseBpm: 104,
    source: 'Theme from The Blue Danube (1866)',
    composer: 'Johann Strauss II',
    license: 'Public domain',
    tip: 'Lean on beat one and make beats two and three lighter so the waltz feels like it is floating.',
    left: `
      C3:1 C3+G3:2 | C3:1 C3+G3:2 | C3:1 C3+G3:2 | C3:1 C3+G3:2 |
      C3:1 C3+G3:2 | F2:1 F2+C3:2 | C3:1 C3+G3:2 | G2:1 G2+D3:2 |
      C3:1 C3+G3:2 | C3:1 C3+G3:2 | G2:1 G2+B3:2 | C3:1 C3+G3:2
    `,
    right: `
      C4:1 E4:1 G4:1 | G4:2 E4:1 | G4:2 E4:1 | G4:3 |
      A4:1 G4:1 E4:1 | F4:1 A4:1 G4:1 | E4:1 G4:2 | D4:3 |
      C4:1 E4:1 G4:1 | G4:2 E4:1 | G4:1 A4:1 B4:1 | C5:3
    `,
  },

  // ── Unit 6 · Classical & vintage pop (Songbook 3) ───────────────────────
  {
    id: 'minuet-in-g',
    track: 'songbook',
    unit: 6,
    order: 1,
    title: 'Minuet in G',
    subtitle: 'The stately little dance from the Anna Magdalena Bach notebook.',
    key: 'G major',
    timeSignature: [3, 4],
    baseBpm: 100,
    source: 'Minuet in G, BWV Anh. 114 (c. 1725)',
    composer: 'Christian Petzold',
    license: 'Public domain',
    tip: 'Keep the eighth-note pairs neat and give each bar a small lift on beat one.',
    left: `
      G2:1 G2+D3:2 | G2:1 G2+D3:2 | C3:1 C3+G3:2 | G2:1 G2+D3:2 |
      C3:1 C3+G3:2 | G2:1 G2+D3:2 | D3:1 D3+A3:2 | G2+D3:3
    `,
    right: `
      D4:1 G4:1 A4:1 | B4:0.5 C5:0.5 D5:1 G4:1 | E4:1 C4:1 D4:1 | E4:0.5 F#4:0.5 G4:1 G4:1 |
      C5:1 D5:1 C5:1 | B4:1 A4:1 G4:1 | F#4:1 G4:1 A4:1 | B4:1 G4:2
    `,
  },
  {
    id: 'surprise-symphony',
    track: 'songbook',
    unit: 6,
    order: 2,
    title: 'Surprise Symphony',
    subtitle: 'Haydn’s playful theme with a neat little turn at the end.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 88,
    source: 'Theme from Symphony No. 94 (1791)',
    composer: 'Joseph Haydn',
    license: 'Public domain',
    tip: 'Play the repeated quarter notes with a clear, even touch — the surprise is in the sudden changes.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | G2+D3:2 G2+D3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+E3:2 C3+E3:2
    `,
    right: `
      C4:1 C4:1 E4:1 E4:1 | G4:1 G4:1 E4:2 | F4:1 F4:1 D4:1 D4:1 | B3:1 B3:1 G3:2 |
      C4:1 C4:1 E4:1 E4:1 | G4:1 G4:1 E4:2 | F4:1 F4:1 D4:1 D4:1 | B3:1 B3:1 C4:2
    `,
  },
  {
    id: 'eine-kleine-nachtmusik',
    track: 'songbook',
    unit: 6,
    order: 3,
    title: 'Eine kleine Nachtmusik',
    subtitle: 'Mozart’s bright opening fanfare, arranged for two hands.',
    key: 'G major',
    timeSignature: [4, 4],
    baseBpm: 92,
    source: 'Opening of Eine kleine Nachtmusik (1787)',
    composer: 'Wolfgang Amadeus Mozart',
    license: 'Public domain',
    tip: 'Keep the opening eighth notes crisp and separate, then relax into the longer notes.',
    left: `
      G2+D3:2 G2+D3:2 | G2+D3:2 G2+D3:2 | C3+G3:2 C3+G3:2 | D3+A3:2 D3+A3:2 |
      G2+D3:2 G2+D3:2 | G2+D3:2 G2+D3:2 | D3+A3:2 D3+A3:2 | G2+D3:4
    `,
    right: `
      G4:0.5 D4:0.5 G4:0.5 D4:0.5 G4:0.5 B4:0.5 D5:1 | D5:2 B4:1 G4:1 |
      C5:1 B4:1 A4:1 G4:1 | F#4:1 A4:1 D4:1 D4:1 |
      G4:0.5 D4:0.5 G4:0.5 D4:0.5 G4:0.5 B4:0.5 D5:1 | D5:2 B4:1 G4:1 |
      A4:1 B4:1 A4:1 F#4:1 | G4:4
    `,
  },
  {
    id: 'in-the-hall-of-the-mountain-king',
    track: 'songbook',
    unit: 6,
    order: 4,
    title: 'In the Hall of the Mountain King',
    subtitle: 'Grieg’s creeping theme, first low and then an octave higher.',
    key: 'A minor',
    timeSignature: [4, 4],
    baseBpm: 84,
    source: 'Theme from Peer Gynt (1875)',
    composer: 'Edvard Grieg',
    license: 'Public domain',
    tip: 'The second half repeats the first an octave higher — keep the rhythm exactly the same.',
    left: `
      A2+E3:2 A2+E3:2 | A2+E3:2 A2+E3:2 | E2+B2:2 E2+B2:2 | A2+E3:2 A2+E3:2 |
      A2+E3:2 A2+E3:2 | A2+E3:2 A2+E3:2 | E2+B2:2 E2+B2:2 | A2+E3:4
    `,
    right: `
      A3:1 B3:1 C4:1 D4:1 | E4:1 C4:1 E4:1 D#4:1 | B3:1 D#4:1 E4:1 B3:1 | A3:4 |
      A4:1 B4:1 C5:1 D5:1 | E5:1 C5:1 E5:1 D#5:1 | B4:1 D#5:1 E5:1 B4:1 | A4:4
    `,
  },
  {
    id: 'take-me-out-to-the-ball-game',
    track: 'songbook',
    unit: 6,
    order: 5,
    title: 'Take Me Out to the Ball Game',
    subtitle: 'The 1908 seventh-inning waltz, simplified into three bars of melody at a time.',
    key: 'C major',
    timeSignature: [3, 4],
    baseBpm: 96,
    source: '“Take Me Out to the Ball Game” (1908)',
    composer: 'Albert Von Tilzer',
    license: 'Public domain',
    sourceUrl: 'https://en.wikipedia.org/wiki/Take_Me_Out_to_the_Ball_Game',
    tip: 'Keep the waltz sway steady and let the G♯ in bar 7 slip by quickly.',
    left: `
      C3:1 C3+G3:2 | C3:1 C3+G3:2 | G2:1 G2+D3:2 | C3:1 C3+G3:2 |
      C3:1 C3+G3:2 | G2:1 G2+D3:2 | C3:1 C3+G3:2 | C3:1 C3+G3:2 |
      D3:1 D3+A3:2 | G2:1 G2+D3:2 | C3:1 C3+G3:2 | C3:1 C3+G3:2
    `,
    right: `
      C4:1 C4:1 C4:1 | G4:1 E4:1 G4:1 | G4:3 | C4:1 C4:1 C4:1 |
      G4:1 E4:1 G4:1 | G4:3 | A4:1 G#4:1 A4:1 | E4:1 F4:1 G4:1 |
      D4:1 A4:1 C5:1 | G4:2 D4:1 | E4:1 F4:1 G4:1 | C4:3
    `,
  },
  {
    id: 'when-the-saints-go-marching-in',
    track: 'songbook',
    unit: 6,
    order: 6,
    title: 'When the Saints Go Marching In',
    subtitle: 'A joyful spiritual with a repeated opening call and a steady chord pulse.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 96,
    source: 'Traditional spiritual',
    composer: 'Traditional',
    license: 'Public domain',
    sourceUrl: 'https://en.wikipedia.org/wiki/When_the_Saints_Go_Marching_In',
    tip: 'The first three bars repeat the same little phrase; keep each one fresh and clear.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:4
    `,
    right: `
      C4:1 E4:1 F4:1 G4:1 | C4:1 E4:1 F4:1 G4:1 | C4:1 E4:1 F4:1 G4:1 | E4:1 C4:1 E4:1 D4:1 |
      E4:1 E4:1 D4:1 C4:1 | C4:1 E4:1 G4:1 G4:1 | G4:1 F4:1 E4:1 D4:1 | C4:4
    `,
  },
  {
    id: 'down-by-the-riverside',
    track: 'songbook',
    unit: 6,
    order: 7,
    title: 'Down by the Riverside',
    subtitle: 'A relaxed spiritual in C major with an easy call-and-answer shape.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 92,
    source: 'Traditional spiritual',
    composer: 'Traditional',
    license: 'Public domain',
    sourceUrl: 'https://en.wikipedia.org/wiki/Down_by_the_Riverside',
    tip: 'Keep the left hand smooth and unhurried so the tune can sing over the top.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:4
    `,
    right: `
      G4:1 G4:1 G4:1 E4:1 | G4:1 A4:1 G4:1 E4:1 | C4:1 D4:1 E4:1 G4:1 | G4:2 E4:2 |
      G4:1 G4:1 G4:1 E4:1 | G4:1 A4:1 G4:1 E4:1 | D4:1 E4:1 D4:1 C4:1 | C4:4
    `,
  },
  {
    id: 'ive-been-working-on-the-railroad',
    track: 'songbook',
    unit: 6,
    order: 8,
    title: 'I’ve Been Working on the Railroad',
    subtitle: 'A sturdy American work song with a bright D in the right hand.',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 96,
    source: 'Traditional American folk song',
    composer: 'Traditional',
    license: 'Public domain',
    sourceUrl: 'https://en.wikipedia.org/wiki/I%27ve_Been_Working_on_the_Railroad',
    tip: 'Keep the repeated opening figure strong each time, then let the last note settle.',
    left: `
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 |
      C3+G3:2 C3+G3:2 | C3+G3:2 C3+G3:2 | G2+D3:2 G2+D3:2 | C3+G3:4
    `,
    right: `
      G4:1 G4:1 D5:1 G4:1 | D5:1 G4:1 A4:1 G4:1 | B4:1 G4:1 C5:1 G4:1 | D5:4 |
      G4:1 G4:1 D5:1 G4:1 | D5:1 G4:1 A4:1 G4:1 | B4:1 G4:1 C5:1 D5:1 | C5:4
    `,
  },
  {
    id: 'home-sweet-home',
    track: 'songbook',
    unit: 6,
    order: 9,
    title: 'Home, Sweet Home',
    subtitle: 'Henry Bishop’s 1823 song, with a gentle B♭ major lift in the middle.',
    key: 'F major',
    timeSignature: [4, 4],
    baseBpm: 72,
    source: '“Home! Sweet Home!” (1823)',
    composer: 'Henry Bishop',
    license: 'Public domain',
    tip: 'Let the two B♭ chords in bars 3 and 6 bloom, then relax back to F.',
    left: `
      F2+C3:2 F2+C3:2 | F2+C3:2 F2+C3:2 | Bb2+F3:2 Bb2+F3:2 | C3+G3:2 C3+G3:2 |
      F2+C3:2 F2+C3:2 | Bb2+F3:2 Bb2+F3:2 | C3+G3:2 C3+G3:2 | F2+C3:4
    `,
    right: `
      F4:1 G4:1 A4:1 C5:1 | A4:1 G4:1 F4:2 | Bb4:1 A4:1 G4:1 F4:1 | G4:2 C4:2 |
      A4:1 C5:1 A4:1 F4:1 | G4:1 A4:1 Bb4:2 | A4:1 G4:1 E4:1 C4:1 | F4:4
    `,
  },
];
