/* global React */
const { useMemo, useState, useEffect, useRef, useCallback } = React;

// ─── Barcode strip ─────────────────────────────────────────
function makeBars(seed, count) {
  const out = [];
  let s = seed;
  for (let i = 0; i < count; i++) {
    s = (s * 9301 + 49297) % 233280;
    const r = s / 233280;
    out.push({ w: 1 + Math.round(r * 3), h: 50 + Math.round(r * 50) });
  }
  return out;
}

function Barcode({ count = 40, seed = 7, className = '' }) {
  const bars = useMemo(() => makeBars(seed, count), [seed, count]);
  return (
    <div className={`hdr__barcode ${className}`}>
      {bars.map((b, i) => (
        <span key={i} style={{ width: b.w + 'px', height: b.h + '%' }} />
      ))}
    </div>
  );
}

// ─── Persistence helpers ───────────────────────────────────
function useStored(key, initial) {
  const [v, setV] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return initial;
      const parsed = JSON.parse(raw);
      return { ...initial, ...parsed };
    } catch { return initial; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch {}
  }, [key, v]);
  return [v, setV];
}

// ─── Editable text slot ────────────────────────────────────
function EditableSlot({ value, placeholder, onChange, size, className = '', locked = false }) {
  const ref = useRef(null);
  const onInput = () => !locked && onChange(ref.current.innerText);
  // Keep DOM in sync only when external value changes (not on every keystroke)
  useEffect(() => {
    if (ref.current && ref.current.innerText !== value) {
      ref.current.innerText = value || '';
    }
  }, [value]);
  return (
    <div className={`field__slot ${size === 'lg' ? 'field__slot--lg' : ''} field__slot--edit ${value ? 'is-filled' : 'is-empty'} ${className}`}>
      <span
        ref={ref}
        className="field__edit"
        contentEditable={!locked}
        suppressContentEditableWarning
        spellCheck={false}
        onInput={onInput}
        data-ph={placeholder}
      />
    </div>
  );
}

// ─── PFP upload zone ───────────────────────────────────────
function PfpSlot({ src, onChange, locked = false }) {
  const fileRef = useRef(null);
  const onPick = () => { if (!locked) fileRef.current?.click(); };
  const onFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => onChange(r.result);
    r.readAsDataURL(f);
  };
  const onDrop = (e) => {
    e.preventDefault();
    if (locked) return;
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => onChange(r.result);
    r.readAsDataURL(f);
  };
  const onDragOver = (e) => e.preventDefault();
  const onClear = (e) => { e.stopPropagation(); if (!locked) onChange(''); };

  return (
    <div
      className={`pfp ${src ? 'pfp--filled' : ''}`}
      onClick={onPick}
      onDrop={onDrop}
      onDragOver={onDragOver}
      role="button"
      tabIndex={0}
      title={locked ? 'System-generated PRINTRN image' : (src ? 'Click to replace' : 'Click or drop an image')}
    >
      <input ref={fileRef} type="file" accept="image/*" onChange={onFile} style={{display:'none'}} />
      {src ? (
        <>
          <img className="pfp__img" src={src} alt="" />
          {!locked && <button className="pfp__clear" onClick={onClear} title="Remove">×</button>}
        </>
      ) : (
        <>
          <div className="pfp__corner">{`{pfp}`}</div>
          <div className="pfp__icon" />
          <div className="pfp__label">{locked ? <>SYSTEM<br/>PRINTRN IMAGE</> : <>DROP<br/>PFP HERE</>}</div>
        </>
      )}
    </div>
  );
}

// ─── The badge ─────────────────────────────────────────────
function PrintrnBadge({ storageKey = 'printrn-badge-v1', initial = {}, showLanyard = true, mascotSrc = 'assets/mascot-cutout.png', systemManaged = true }) {
  const [data, setData] = useStored(storageKey, {
    name: '', token_id: '', department: '',
    status: '', title: '', clearance: 0, pfp: '',
    ...initial,
  });
  const set = (k) => (v) => setData(d => ({ ...d, [k]: v }));
  const setClearance = (n) => {
    if (systemManaged) return;
    setData(d => ({ ...d, clearance: d.clearance === n ? n - 1 : n }));
  };

  return (
    <div className="badge-wrap">
      {showLanyard && (
        <div className="lanyard">
          <div className="lanyard__strap">
            <span>PRINTRN</span>
            <span>PRINTRN</span>
          </div>
          <div className="lanyard__clip" />
        </div>
      )}
      <div className="sleeve">
        <div className="sleeve__holes">
          <span /><span /><span /><span /><span /><span />
        </div>
        <div className="card">
          {/* Header */}
          <div className="hdr">
            <div className="hdr__logo">printrn</div>
            <div className="hdr__globe" style={{ marginLeft: 'auto' }} />
          </div>
          <div className="hdr__strip">
            <Barcode count={60} seed={11} />
          </div>

          {/* Main fields */}
          <div className="main">
            <PfpSlot src={data.pfp} onChange={set('pfp')} locked={systemManaged} />
            <div className="fields">
              <div className="field field--name">
                <div className="field__label">EMPLOYEE</div>
                <EditableSlot value={data.name} placeholder="{name}" onChange={set('name')} size="lg" />
              </div>
              <div className="field">
                <div className="field__label">ID NUMBER</div>
                <EditableSlot value={data.token_id} placeholder="{token_id}" onChange={set('token_id')} />
              </div>
              <div className="field">
                <div className="field__label">DEPARTMENT SCORE</div>
                <EditableSlot value={data.department} placeholder="{department_score}" onChange={set('department')} locked={systemManaged} />
              </div>
              <div className="field">
                <div className="field__label">CLEARANCE LEVEL</div>
                <div className="clearance">
                  {[1,2,3,4,5].map(n => (
                    <button
                      key={n}
                      className={`clearance__pip ${n <= data.clearance ? 'is-on' : ''}`}
                      onClick={() => setClearance(n)}
                      title={systemManaged ? 'Clearance is based on wallet + staked balance' : `Set clearance ${n}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Sub */}
          <div className="sub">
            <div className="clockin">
              <img className="clockin__mascot" src={mascotSrc} alt="" />
              <div className="clockin__txt">CLOCK IN.<br/>PRINT.<br/>WIN.</div>
            </div>
            <div className="status">
              <div className="status__head">
                <div className="status__label">STATUS</div>
                <div className="status__stripes">
                  <span /><span /><span /><span />
                </div>
              </div>
              <EditableSlot
                value={data.status}
                placeholder="{status}"
                onChange={set('status')}
                className="status__box"
              />
            </div>
          </div>

          {/* Footer */}
          <div className="ftr">
            <div className="ftr__printer">
              <div className="ftr__paper" />
            </div>
            <div className="ftr__title">
              <EditableSlot
                value={data.title}
                placeholder="{title}"
                onChange={set('title')}
                className="ftr__title-slot"
              />
              <small>OF PRINTRN</small>
            </div>
            <div>
              <div className="ftr__slogan">ALL PAPER. NO SLEEP.</div>
              <Barcode count={26} seed={5} className="ftr__barcode" />
            </div>
          </div>

          <div className="wear" />
        </div>
      </div>
    </div>
  );
}

// ─── Reset helper exposed for canvas chrome ─────────────
function ResetBadgeButton({ storageKey = 'printrn-badge-v1', children = 'Clear all fields' }) {
  const onClear = () => {
    localStorage.removeItem(storageKey);
    location.reload();
  };
  return (
    <button onClick={onClear} className="badge-reset">{children}</button>
  );
}

Object.assign(window, { PrintrnBadge, ResetBadgeButton });
