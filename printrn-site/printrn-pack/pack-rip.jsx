/* global React */
// Pack-rip widget: 3D spinning pack -> tear -> fan -> flip 5 cards
// with procedural Web Audio SFX.

const { useState, useRef, useEffect, useMemo } = React;

// ────────────── Procedural SFX (Web Audio) ──────────────
function makeSfx() {
  let ctx = null;
  let enabled = true;
  const ensure = () => {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  };

  // Filtered noise burst — paper rip
  const rip = () => {
    if (!enabled) return;
    const c = ensure();
    const dur = 0.9;
    const buf = c.createBuffer(1, c.sampleRate * dur, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const t = i / data.length;
      // crackly rip with stutters
      const stutter = 1 - Math.pow(Math.sin(t * 60 + Math.random() * 4), 2) * 0.35;
      data[i] = (Math.random() * 2 - 1) * (1 - t * 0.6) * stutter;
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 1.2;
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.55, c.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    src.connect(bp); bp.connect(gain); gain.connect(c.destination);
    src.start();
  };

  // Short whoosh — card slide
  const whoosh = (pitch = 1) => {
    if (!enabled) return;
    const c = ensure();
    const dur = 0.35;
    const buf = c.createBuffer(1, c.sampleRate * dur, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 1.5);
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(800 * pitch, c.currentTime);
    lp.frequency.exponentialRampToValueAtTime(180, c.currentTime + dur);
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.25, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    src.connect(lp); lp.connect(gain); gain.connect(c.destination);
    src.start();
  };

  // Tone chime — reveal
  const chime = (freq = 880, dur = 0.6, type = 'triangle', vol = 0.18) => {
    if (!enabled) return;
    const c = ensure();
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, c.currentTime);
    gain.gain.setValueAtTime(0.0001, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(vol, c.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    osc.connect(gain); gain.connect(c.destination);
    osc.start();
    osc.stop(c.currentTime + dur);
  };

  // High shimmer — rare pull
  const shimmer = () => {
    if (!enabled) return;
    chime(2093, 1.0, 'sine', 0.12); // C7
    setTimeout(() => chime(2637, 0.9, 'sine', 0.1), 80);   // E7
    setTimeout(() => chime(3136, 0.8, 'sine', 0.08), 160); // G7
  };

  // Card flip with crackle for rare+
  const flip = (rarity) => {
    if (!enabled) return;
    whoosh(1.2);
    const r = (rarity || 'COMMON').toUpperCase();
    if (r === 'RARE') setTimeout(() => chime(523, 0.4, 'triangle', 0.15), 250);
    else if (r === 'EPIC') setTimeout(shimmer, 250);
    else if (r === 'LEGENDARY') {
      setTimeout(shimmer, 250);
      setTimeout(() => chime(1318, 1.5, 'sine', 0.18), 500); // E6
      setTimeout(() => chime(880, 1.5, 'triangle', 0.15), 600);
    }
  };

  return {
    rip, whoosh, chime, shimmer, flip,
    setEnabled: (v) => { enabled = v; },
    isEnabled: () => enabled,
  };
}

// ────────────── Pack widget ──────────────
function PackRip({ onComplete }) {
  // phases: idle -> ripping -> fanning -> flipping -> done
  const [phase, setPhase] = useState('idle');
  const [cards, setCards] = useState(() => window.drawPack());
  const [flipped, setFlipped] = useState([false, false, false, false, false]);
  const [packKey, setPackKey] = useState(0); // remount to reset 3D animation
  const sfxRef = useRef(null);
  const [sfxOn, setSfxOn] = useState(true);

  if (!sfxRef.current) sfxRef.current = makeSfx();

  // Compute best rarity in pack for HUD
  const rarityOrder = ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'];
  const bestRarity = useMemo(
    () => cards.reduce((best, c) =>
      rarityOrder.indexOf(c.rarity) > rarityOrder.indexOf(best) ? c.rarity : best, 'COMMON'),
    [cards]
  );
  const bestStyle = window.RARITY_STYLE[bestRarity];

  // Pack click → rip
  const handleRip = () => {
    if (phase !== 'idle') return;
    setPhase('ripping');
    sfxRef.current.rip();
    setTimeout(() => sfxRef.current.whoosh(0.6), 350);
    setTimeout(() => {
      setPhase('fanning');
      // staggered whooshes as cards fan
      [0,1,2,3,4].forEach(i => setTimeout(() => sfxRef.current.whoosh(0.9 + i*0.05), 100 + i*120));
    }, 1100);
    setTimeout(() => setPhase('flipping'), 2000);
  };

  const handleFlip = (i) => {
    if (phase !== 'flipping' && phase !== 'done') return;
    if (flipped[i]) return;
    sfxRef.current.flip(cards[i].rarity);
    const next = [...flipped]; next[i] = true; setFlipped(next);
    if (next.every(Boolean)) {
      setTimeout(() => {
        setPhase('done');
        // final flourish for high rarity pull
        if (bestRarity === 'LEGENDARY' || bestRarity === 'EPIC') {
          sfxRef.current.shimmer();
        } else if (bestRarity === 'RARE') {
          sfxRef.current.chime(659, 0.5, 'triangle', 0.18);
        }
        onComplete?.(cards);
      }, 700);
    }
  };

  const handleNewPack = () => {
    setCards(window.drawPack());
    setFlipped([false, false, false, false, false]);
    setPhase('idle');
    setPackKey(k => k + 1);
  };

  const handleFlipAll = () => {
    if (phase !== 'flipping') return;
    cards.forEach((c, i) => {
      if (!flipped[i]) setTimeout(() => handleFlip(i), i * 180);
    });
  };

  const toggleSfx = () => {
    const next = !sfxOn;
    setSfxOn(next);
    sfxRef.current.setEnabled(next);
  };

  // Phase label for HUD
  const phaseLabel = {
    idle: 'READY',
    ripping: 'RIPPING…',
    fanning: 'DEALING',
    flipping: 'REVEAL · CLICK CARDS',
    done: 'COMPLETE',
  }[phase];

  return (
    <div className="stage" data-phase={phase}>
      <div className="stage__hud">
        STATE · <span className="stage__phase">{phaseLabel}</span>
      </div>
      <button className="sfx-toggle" onClick={toggleSfx}>
        {sfxOn ? '🔊 SFX ON' : '🔇 SFX OFF'}
      </button>

      <div className="stage__glow" style={{
        '--stage-glow': phase === 'done' || phase === 'flipping' ? bestStyle.glow.replace('0.7','0.5').replace('0.55','0.4') : 'rgba(79,70,229,0.35)',
      }} />

      <div className="burst" style={{'--burst-color': bestStyle.color}}>
        {(bestRarity === 'EPIC' || bestRarity === 'LEGENDARY') && phase !== 'idle' ? (
          <>
            <div className="burst__beam" style={{transform: 'rotate(0deg)'}} />
            <div className="burst__beam" style={{transform: 'rotate(45deg)'}} />
            <div className="burst__beam" style={{transform: 'rotate(90deg)'}} />
            <div className="burst__beam" style={{transform: 'rotate(135deg)'}} />
          </>
        ) : null}
      </div>

      {phase !== 'fanning' && phase !== 'flipping' && phase !== 'done' && (
        <Pack3D key={packKey} state={phase} onClick={handleRip} />
      )}

      <div className={`fan ${phase === 'fanning' || phase === 'flipping' || phase === 'done' ? 'fan--open' : ''}`}>
        {cards.map((c, i) => (
          <div
            key={i}
            data-i={i}
            className={`fan__slot ${flipped[i] ? 'is-flipped' : ''}`}
            onClick={() => handleFlip(i)}
          >
            <div className="flipper">
              <div className="flipper__side flipper__side--back">
                <CardBack size="xs" />
              </div>
              <div className="flipper__side flipper__side--front">
                <CardFront data={c} size="xs" />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className={`summary ${phase === 'done' ? 'is-on' : ''}`}>
        <span>PULL · {cards.length} CARDS</span>
        <span className="summary__hit" style={{color: bestStyle.color}}>
          {bestRarity === 'COMMON' ? 'NO HITS' : `${bestRarity} PULL`}
        </span>
      </div>
    </div>
  );
}

function Pack3D({ state, onClick }) {
  const ref = useRef(null);
  // optional: mouse parallax tilt when idle
  useEffect(() => {
    if (state !== 'idle') return;
    const el = ref.current;
    if (!el) return;
    const stage = el.closest('.stage');
    if (!stage) return;
    let raf = 0;
    const onMove = (e) => {
      const r = stage.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        el.style.setProperty('--pack-y', `${x * 40}deg`);
        el.style.setProperty('--pack-x', `${-8 - y * 18}deg`);
      });
    };
    stage.addEventListener('mousemove', onMove);
    return () => { stage.removeEventListener('mousemove', onMove); cancelAnimationFrame(raf); };
  }, [state]);

  const cls = ['pack', state === 'idle' && 'pack--float', state === 'ripping' && 'pack--torn'].filter(Boolean).join(' ');
  return (
    <div
      className={cls}
      ref={ref}
      onClick={onClick}
      style={{ cursor: state === 'idle' ? 'pointer' : 'default' }}
    >
      <div className="pack__face pack__face--front foil-rainbow">
        <div className="tear-clip foil-rainbow" />
        <div className="pack__brand">
          <div className="pack__top-strip">PRINTR · OFFICE SUPPLIES</div>
          <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:6}}>
            <div className="pack__logo">PRINT<em>RN</em></div>
            <div className="pack__sub">PACK · S1</div>
          </div>
          <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:8}}>
            <img className="pack__char" src={window.__packMascotSrc || 'assets/mascot-cutout.png'} alt="" />
            <div className="pack__count">5 CARDS</div>
          </div>
        </div>
        <div className="pack__notch" />
        <div className="pack__lid foil-rainbow" />
      </div>
      <div className="pack__face pack__face--back">
        <div className="pack__brand" style={{justifyContent:'center',gap:18}}>
          <div className="pack__logo" style={{fontSize:28}}>PRINT<em>RN</em></div>
          <div style={{fontFamily:'JetBrains Mono, monospace',fontSize:11,letterSpacing:'0.15em',color:'rgba(255,255,255,0.7)',padding:'0 16px',textAlign:'center',lineHeight:1.5}}>
            5 OFFICE FILES INSIDE.<br/>1 GUARANTEED UNCOMMON+.<br/>1:120 LEGENDARY ODDS.
          </div>
          <div className="pack__top-strip" style={{height:24}}>SERIES 01 · 2026</div>
        </div>
      </div>
      <div className="pack__face pack__face--right" />
      <div className="pack__face pack__face--left" />
      <div className="pack__face pack__face--top" />
      <div className="pack__face pack__face--bottom" />
    </div>
  );
}

window.PackRip = PackRip;
