/* global React */
// Card face — front of an NFT card. Reads style vars from RARITY_STYLE.

const STAT_LABELS = ['CLR', 'CFE', 'MEM', 'STM'];

function CardFront({ data, size = 'md' }) {
  const r = window.RARITY_STYLE[data.rarity] || window.RARITY_STYLE.COMMON;
  const cls = [
    'card',
    size === 'lg' && 'card--lg',
    size === 'xs' && 'card--xs',
    data.holo && 'card--holo',
    data.rarity === 'LEGENDARY' && 'card--legendary',
  ].filter(Boolean).join(' ');
  const style = {
    '--card-edge': r.edge,
    '--card-rarity': r.color,
    '--card-glow': r.glow,
    '--card-bg': `radial-gradient(circle at 50% 60%, ${data.tint}, ${shade(data.tint, -28)})`,
  };
  const hasArt = !!data.art;
  return (
    <div className={cls} style={style}>
      <div className="card__hdr">
        <span>PRINTR · {data.id}</span>
        <span className="card__hdr-r">{r.label}</span>
      </div>
      <div className="card__serial">#001 / 256</div>
      <div className="card__stamp">{r.label}</div>
      <div className={`card__art ${hasArt ? 'card__art--photo' : ''}`}>
        {hasArt ? (
          <img
            className="card__art-img"
            src={data.art}
            alt={data.name}
            style={{ objectPosition: data.focus || 'center' }}
          />
        ) : (
          <>
            <div className="card__art-glyph">{initials(data.name)}</div>
            <CharacterPlaceholder name={data.name} tint={data.tint} variant={data.id} />
          </>
        )}
      </div>
      <div className="card__meta">
        <div className="card__name">{data.name}</div>
        <div className="card__handle">
          <span>{data.handle}</span>
          <span className="card__handle-dept">{data.dept}</span>
        </div>
        <div className="card__flavor">"{data.flavor}"</div>
      </div>
      <div className="card__stats">
        {data.stats.map((v, i) => (
          <div key={i} className="card__stat">
            <span>{STAT_LABELS[i]}</span>
            <span className="card__stat-v">{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function CardBack({ size = 'md' }) {
  const cls = ['cardback', size === 'lg' && 'card--lg', size === 'xs' && 'card--xs'].filter(Boolean).join(' ');
  return (
    <div className={cls}>
      <div className="cardback__seal">PRTR</div>
      <div className="cardback__logo">PRINT<em>RN</em></div>
      <div className="cardback__sub">OFFICE FILES · S1</div>
      <div className="cardback__strip">
        <span>SERIES 01</span>
        <span>2026</span>
      </div>
    </div>
  );
}

// Stylized SVG silhouette placeholder. To be replaced with real character art at mint.
function CharacterPlaceholder({ name, tint, variant }) {
  // pick a body pose seed from variant string for variation
  const seed = (variant || name || 'x').split('').reduce((s, c) => s + c.charCodeAt(0), 0);
  const pose = seed % 4;
  const cap = ['PRTR', 'INTRN', 'COFFE', 'PRNT'][seed % 4];
  const hairStyle = (seed % 3);
  return (
    <svg viewBox="0 0 200 220" style={{position:'absolute',inset:0,width:'100%',height:'100%',zIndex:2}} preserveAspectRatio="xMidYMax meet">
      {/* shadow */}
      <ellipse cx="100" cy="208" rx="55" ry="6" fill="rgba(0,0,0,0.35)" />
      {/* body */}
      <path d={bodyPath(pose)} fill="#f5e9d2" stroke="#0a0a0a" strokeWidth="2.2" strokeLinejoin="round" />
      {/* shirt */}
      <path d={shirtPath(pose)} fill="#fff" stroke="#0a0a0a" strokeWidth="2.2" strokeLinejoin="round" />
      {/* hair */}
      {hairStyle === 1 && <path d="M65,68 Q60,42 100,38 Q140,42 135,68 Q130,55 100,52 Q70,55 65,68 Z" fill="#0a0a0a" />}
      {hairStyle === 2 && <path d="M55,80 Q50,46 100,40 Q150,46 145,80 L150,120 L138,90 Q120,78 100,78 Q80,78 62,90 L50,120 Z" fill="#0a0a0a" />}
      {/* head */}
      <ellipse cx="100" cy="76" rx="32" ry="36" fill="#f5e9d2" stroke="#0a0a0a" strokeWidth="2.2" />
      {/* cap */}
      <path d="M62,58 Q60,38 100,36 Q140,38 138,58 L138,68 L62,68 Z" fill="#fff" stroke="#0a0a0a" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M58,66 L142,66 L150,76 L50,76 Z" fill="#fff" stroke="#0a0a0a" strokeWidth="2.2" strokeLinejoin="round" />
      <text x="100" y="56" fontFamily="Archivo Black, sans-serif" fontSize="12" fill="#0a0a0a" textAnchor="middle">{cap}</text>
      {/* sunglasses w/ rainbow */}
      <rect x="70" y="74" width="60" height="14" rx="3" fill="#0a0a0a" />
      <defs>
        <linearGradient id={`g-${seed}`} x1="0" x2="1">
          <stop offset="0%" stopColor="#ff5d8f" />
          <stop offset="33%" stopColor="#ffae00" />
          <stop offset="66%" stopColor="#4dffae" />
          <stop offset="100%" stopColor="#4fc5ff" />
        </linearGradient>
      </defs>
      <rect x="73" y="76" width="22" height="9" rx="2" fill={`url(#g-${seed})`} />
      <rect x="105" y="76" width="22" height="9" rx="2" fill={`url(#g-${seed})`} />
      {/* mouth */}
      <path d={['M88,100 Q100,108 112,100','M88,104 L112,104','M86,98 Q100,112 114,98','M90,102 Q100,98 110,102'][pose]} stroke="#0a0a0a" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      {/* prop */}
      {pose === 0 && <PropCoffee tint={tint} />}
      {pose === 1 && <PropPaper />}
      {pose === 2 && <PropClipboard tint={tint} />}
      {pose === 3 && <PropPrinter tint={tint} />}
    </svg>
  );
}

function bodyPath(pose) {
  // simple shoulders + neck
  return 'M68,112 Q68,108 78,108 L80,110 L88,108 L88,118 L92,112 L108,112 L112,118 L112,108 L122,108 Q132,108 132,112 L138,120 L156,140 L150,180 L158,220 L42,220 L50,180 L44,140 Z';
}
function shirtPath(pose) {
  return 'M70,116 L82,122 L92,116 L108,116 L118,122 L130,116 L156,140 L150,180 L158,220 L42,220 L50,180 L44,140 Z';
}
function PropCoffee({ tint }) {
  return (
    <g>
      <rect x="138" y="142" width="22" height="32" rx="2" fill="#d6b88a" stroke="#0a0a0a" strokeWidth="1.8" />
      <rect x="138" y="142" width="22" height="6" fill="#fff" stroke="#0a0a0a" strokeWidth="1.8" />
      <line x1="143" y1="138" x2="145" y2="132" stroke="#fff" strokeWidth="1.5" opacity="0.5" />
      <line x1="149" y1="138" x2="151" y2="130" stroke="#fff" strokeWidth="1.5" opacity="0.5" />
    </g>
  );
}
function PropPaper() {
  return (
    <g>
      <rect x="36" y="152" width="34" height="44" fill="#fff" stroke="#0a0a0a" strokeWidth="1.8" transform="rotate(-8 50 175)" />
      <line x1="40" y1="160" x2="64" y2="160" stroke="#0a0a0a" strokeWidth="1" opacity="0.6" transform="rotate(-8 50 175)" />
      <line x1="40" y1="166" x2="60" y2="166" stroke="#0a0a0a" strokeWidth="1" opacity="0.6" transform="rotate(-8 50 175)" />
      <line x1="40" y1="172" x2="64" y2="172" stroke="#0a0a0a" strokeWidth="1" opacity="0.6" transform="rotate(-8 50 175)" />
    </g>
  );
}
function PropClipboard({ tint }) {
  return (
    <g>
      <rect x="132" y="138" width="32" height="44" fill={tint || '#4F46E5'} stroke="#0a0a0a" strokeWidth="1.8" />
      <rect x="142" y="134" width="12" height="6" fill="#0a0a0a" />
      <line x1="138" y1="150" x2="156" y2="150" stroke="#fff" strokeWidth="1.2" />
      <line x1="138" y1="158" x2="156" y2="158" stroke="#fff" strokeWidth="1.2" />
      <line x1="138" y1="166" x2="150" y2="166" stroke="#fff" strokeWidth="1.2" />
    </g>
  );
}
function PropPrinter({ tint }) {
  return (
    <g>
      <rect x="34" y="160" width="38" height="22" fill={tint || '#9aa4b2'} stroke="#0a0a0a" strokeWidth="1.8" />
      <rect x="40" y="155" width="26" height="8" fill="#fff" stroke="#0a0a0a" strokeWidth="1.8" />
      <rect x="38" y="170" width="6" height="4" fill="#0a0a0a" />
    </g>
  );
}

function initials(name) {
  return name.split(' ').map(s => s[0]).join('').slice(0, 3);
}
function shade(hex, percent) {
  const num = parseInt((hex || '#888').slice(1), 16);
  let r = (num >> 16) + percent;
  let g = ((num >> 8) & 0xff) + percent;
  let b = (num & 0xff) + percent;
  r = Math.max(0, Math.min(255, r));
  g = Math.max(0, Math.min(255, g));
  b = Math.max(0, Math.min(255, b));
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}

Object.assign(window, { CardFront, CardBack, CharacterPlaceholder });
