// roster.js — PRINTR PACK · Series 01 · 20 cards
// All artwork drawn from the official PRINTRN universe (printr.money mascots).
// Edit names/handles/depts/flavor/stats here. Mint pipeline pulls from this file.

window.ROSTER = [
  // ─────────────── COMMON (Toner) — 6 ───────────────
  { id: 'PRT-001', name: 'THE INTERN',     handle: '@printrn',     rarity: 'COMMON',    dept: 'PRINT OPS',     flavor: 'Show up. Print. Repeat.',
    stats: [3, 5, 4, 5], tint: '#9aa4b2', art: 'assets/cards/pose-stance.jpg',  focus: 'center 20%' },
  { id: 'PRT-002', name: 'SHADES UP',      handle: '@shadesup',    rarity: 'COMMON',    dept: 'STREET',        flavor: 'Looks before he prints.',
    stats: [4, 4, 5, 4], tint: '#9aa4b2', art: 'assets/cards/pose-shades.jpg',  focus: 'center 20%' },
  { id: 'PRT-003', name: 'COMMUTE',        handle: '@commute',     rarity: 'COMMON',    dept: 'LOGISTICS',     flavor: 'Burning rubber. Late again.',
    stats: [3, 6, 4, 7], tint: '#7ec4ff', art: 'assets/cards/bike-run.jpg',     focus: 'center 30%' },
  { id: 'PRT-004', name: 'THE LOBBY',      handle: '@lobby',       rarity: 'COMMON',    dept: 'RECEPTION',     flavor: 'Smile for the wall photo.',
    stats: [3, 4, 5, 4], tint: '#c0a890', art: 'assets/cards/lobby.jpg',        focus: '70% center' },
  { id: 'PRT-005', name: 'LIFTOFF',        handle: '@liftoff',     rarity: 'COMMON',    dept: 'LAUNCH BAY',    flavor: 'Hold the printer. We are leaving.',
    stats: [4, 5, 5, 5], tint: '#1a1f3d', art: 'assets/cards/rocket.jpg',       focus: 'center 30%' },
  { id: 'PRT-006', name: 'THE FIX',        handle: '@thefix',      rarity: 'COMMON',    dept: 'REPAIR',        flavor: 'Gears in. Gears out. Gears in.',
    stats: [5, 4, 3, 6], tint: '#6e7a8a', art: 'assets/cards/fix-it.png',       focus: 'center' },

  // ─────────────── UNCOMMON (Ink) — 5 ───────────────
  { id: 'PRT-101', name: 'BBQ DAD',        handle: '@grilldad',    rarity: 'UNCOMMON',  dept: 'OFF DUTY',      flavor: 'Medium rare. Always medium rare.',
    stats: [4, 6, 6, 6], tint: '#c47842', art: 'assets/cards/bbq.jpg',          focus: 'center 25%' },
  { id: 'PRT-102', name: 'BUN-BUN',        handle: '@bunbun',      rarity: 'UNCOMMON',  dept: 'INMATE 0420',   flavor: 'Five days for a paper jam. Did three.',
    stats: [3, 4, 8, 5], tint: '#5a5a5a', art: 'assets/cards/jail-bun.jpg',     focus: 'center 25%' },
  { id: 'PRT-103', name: 'GREEN BLOB',     handle: '@blob',        rarity: 'UNCOMMON',  dept: 'MASCOT',        flavor: 'Sentient. Concerning. Cute.',
    stats: [4, 3, 9, 6], tint: '#9ac863', art: 'assets/cards/green-blob.jpg',   focus: 'center 50%' },
  { id: 'PRT-104', name: 'ABDUCTED',       handle: '@abducted',    rarity: 'UNCOMMON',  dept: 'MISSING',       flavor: 'BRB. The printer is calling and so are the aliens.',
    stats: [5, 4, 7, 4], tint: '#22c55e', art: 'assets/cards/aliens.jpg',       focus: 'center' },
  { id: 'PRT-105', name: 'TO THE MOON',    handle: '@moon',        rarity: 'UNCOMMON',  dept: 'LAUNCH',        flavor: 'Toner. Coffee. Vacuum.',
    stats: [5, 6, 7, 6], tint: '#1a1f3d', art: 'assets/cards/rocket-smile.jpg', focus: 'center 25%' },

  // ─────────────── RARE (Stamp) — 5 ─────────────────
  { id: 'PRT-201', name: 'REDDIE',         handle: '@reddie',      rarity: 'RARE',      dept: 'COPY DESK',     flavor: 'Loyal to the last cocktail.',
    stats: [6, 7, 8, 6], tint: '#EF4444', art: 'assets/cards/beach-reddie.jpg', focus: '70% 50%' },
  { id: 'PRT-202', name: 'BLU',            handle: '@blu',         rarity: 'RARE',      dept: 'CUBICLE 4B',    flavor: 'Cubicle 4B. Do not make eye contact.',
    stats: [7, 5, 7, 7], tint: '#3b82f6', art: 'assets/cards/printer-crew.jpg', focus: '30% 55%' },
  { id: 'PRT-203', name: 'LONG HAIR',      handle: '@longhair',    rarity: 'RARE',      dept: 'CREATIVE',      flavor: 'Vibes are a renewable resource.',
    stats: [6, 5, 9, 6], tint: '#a855f7', art: 'assets/cards/long-hair.jpg',    focus: 'center 25%' },
  { id: 'PRT-204', name: 'POWER COUPLE',   handle: '@duo',         rarity: 'RARE',      dept: 'OFFICE GAMERS', flavor: 'Two controllers. One PRINTRN.',
    stats: [7, 6, 8, 7], tint: '#a855f7', art: 'assets/cards/couch-couple.jpg', focus: 'center 30%' },
  { id: 'PRT-205', name: 'PRINT SNIPER',   handle: '@sniper',      rarity: 'RARE',      dept: 'SECURITY',      flavor: 'One paper jam. One shot. One fix.',
    stats: [8, 5, 6, 8], tint: '#4F46E5', art: 'assets/cards/sniper.png',       focus: 'center 30%' },

  // ─────────────── EPIC (Holo) — 3 ──────────────────
  { id: 'PRT-301', name: 'TIFOSI',         handle: '@tifosi',      rarity: 'EPIC',      dept: 'MATCH DAY',     flavor: 'Print clean. Sing loud. Light the flares.',
    stats: [9, 7, 9, 9], tint: '#EF4444', art: 'assets/cards/tifosi.jpg',       focus: 'center 30%', holo: true },
  { id: 'PRT-302', name: 'CULT OF PRINTR', handle: '@cultofprintr', rarity: 'EPIC',     dept: 'INNER CIRCLE',  flavor: 'Welcome to the inner circle. Hoodie included.',
    stats: [8, 6, 10, 7], tint: '#a855f7', art: 'assets/cards/cult-of-printrn.jpg', focus: 'center 30%', holo: true },
  { id: 'PRT-303', name: 'PRINT HEIST',    handle: '@heistcrew',   rarity: 'EPIC',      dept: 'ISSUE #47',     flavor: 'We grabbed the toner cartridges and we ran.',
    stats: [9, 7, 10, 8], tint: '#7c3aed', art: 'assets/cards/heist.jpg',       focus: 'center', holo: true },

  // ─────────────── LEGENDARY (Print Run) — 1 ────────
  { id: 'PRT-401', name: 'PRINTRN',        handle: '@printrn',     rarity: 'LEGENDARY', dept: 'OFFICE',        flavor: 'Just an intern. Keeping the printer alive.',
    stats: [10, 10, 10, 10], tint: '#F59E0B', art: 'assets/cards/printrn-portrait.jpg', focus: 'center 25%', holo: true, kingpin: true },
];

window.RARITY_STYLE = {
  COMMON:    { weight: 60, label: 'TONER',     color: '#5b6478', glow: 'rgba(120,130,150,0.0)',  edge: '#1a1f2a' },
  UNCOMMON:  { weight: 25, label: 'INK',       color: '#22c55e', glow: 'rgba(34,197,94,0.18)',   edge: '#0e3a1d' },
  RARE:      { weight: 11, label: 'STAMP',     color: '#4F46E5', glow: 'rgba(79,70,229,0.35)',   edge: '#1f1a4a' },
  EPIC:      { weight: 3,  label: 'HOLO',      color: '#a855f7', glow: 'rgba(168,85,247,0.55)',  edge: '#3a1a52' },
  LEGENDARY: { weight: 1,  label: 'PRINT RUN', color: '#F59E0B', glow: 'rgba(245,158,11,0.7)',   edge: '#4a2e08' },
};

window.drawPack = function drawPack() {
  const roster = window.ROSTER;
  const styles = window.RARITY_STYLE;
  const pickByRarity = (excludeCommons = false) => {
    const pool = excludeCommons ? roster.filter(c => c.rarity !== 'COMMON') : roster;
    const totalWeight = pool.reduce((s, c) => s + styles[c.rarity].weight, 0);
    let r = Math.random() * totalWeight;
    for (const c of pool) {
      r -= styles[c.rarity].weight;
      if (r <= 0) return c;
    }
    return pool[0];
  };
  const cards = [];
  for (let i = 0; i < 4; i++) cards.push(pickByRarity(false));
  cards.push(pickByRarity(true)); // last slot: guaranteed Uncommon+
  return cards;
};
