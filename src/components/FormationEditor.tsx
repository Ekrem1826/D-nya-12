import React, { useEffect, useRef, useState } from 'react';
import { getRolesForTeamSize, PENALTY_BOX_DEPTH, PENALTY_BOX_WIDTH, PITCH_HEIGHT, PITCH_WIDTH, TacticalFormation, Team } from '../game/constants';
import { placementError, Positions, startingPositions } from '../game/formation';

interface Props {
  team: Team;
  presets: TacticalFormation[];
  presetIndex: number;
  custom: Positions | null;
  onChange: (index: number, positions: Positions | null) => void;
}

export function FormationEditor({ team, presets, presetIndex, custom, onChange }: Props) {
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const preset = presets[presetIndex];
  const roles = getRolesForTeamSize(preset.positions.length);
  const width = PITCH_WIDTH;
  const height = PITCH_HEIGHT;
  const boxX = (width - PENALTY_BOX_WIDTH) / 2;

  const editing = !!custom;
  useEffect(() => {
    if (editing) field.current?.scrollIntoView({block: 'center'});
  }, [editing]);

  function move(index: number, x: number, y: number) {
    if (!custom || !index) return;
    const warning = placementError(custom, index, x, y);
    setError(warning);
    if (warning) return;
    const next = custom.slice();
    next[index] = [x, y];
    onChange(presetIndex, next);
  }

  function place(index: number, event: React.MouseEvent) {
    const rect = field.current!.getBoundingClientRect();
    move(index, Math.round(width * (event.clientX - rect.left) / rect.width),
      Math.round(height * (event.clientY - rect.top) / rect.height));
  }

  function choose(index: number, edit: boolean) {
    setError('');
    setSelected(null);
    onChange(index, edit ? startingPositions(presets[index]) : null);
  }

  return (
    <section className="mt-4 space-y-2">
      <h4 className="text-xs font-black uppercase tracking-wider text-emerald-300">5. Diziliş</h4>
      <div className="flex gap-2">
        <select aria-label="Hazır diziliş" value={presetIndex}
          onChange={e => choose(Number(e.target.value), false)}
          className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-2 py-3 text-sm font-bold">
          {presets.map((f, i) => <option key={f.id} value={i}>{f.icon} {roles.length === 8 ? f.name : f.name.split(' 1-')[0]}</option>)}
        </select>
        <button type="button" aria-pressed={!!custom} onClick={() => choose(presetIndex, !custom)}
          className="rounded-xl bg-emerald-500/15 border border-emerald-400 px-3 text-xs font-bold text-emerald-200">
          {custom ? 'Hazıra dön' : 'Özel diziliş'}
        </button>
      </div>
      {custom ? <>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-zinc-300">Oyuncuyu sürükle veya seçip sahaya dokun. Kaleci sabit.</p>
          <button className="text-xs font-bold text-amber-300 py-2" onClick={() => choose(presetIndex, true)}>Sıfırla</button>
        </div>
        <div ref={field} className="relative mx-auto w-full max-w-[min(330px,40dvh)] rounded-lg ring-2 ring-white/60"
          style={{ aspectRatio: width / height, background: 'repeating-linear-gradient(#126649 0% 10%, #105c41 10% 20%)' }}
          onClick={e => { if (e.target === e.currentTarget && selected !== null) place(selected, e); }}>
          <svg viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 w-full h-full pointer-events-none"
            fill="none" stroke="white" strokeOpacity=".5" strokeWidth="2" aria-hidden="true">
            <path d={`M0 ${height/2}H${width}`} />
            <circle cx={width/2} cy={height/2} r="66" />
            <circle cx={width/2} cy={height/2} r="8" fill="white" />
            {[0, height - PENALTY_BOX_DEPTH].map(y =>
              <rect key={y} x={boxX} y={y} width={PENALTY_BOX_WIDTH} height={PENALTY_BOX_DEPTH} fill="#052e25" fillOpacity=".55" />)}
            <text x={width/2} y="46" fontSize="17" textAnchor="middle" fill="white" stroke="none">RAKİP KALE ↑</text>
          </svg>
          {custom.map(([x,y], i) => (
            <button type="button" key={i} disabled={!i} aria-label={roles[i].number + ' ' + roles[i].name}
              aria-pressed={selected === i} onClick={() => setSelected(i)}
              style={{ left: x/width*100+'%', top: y/height*100+'%', backgroundColor: i ? team.c : '#18181b',
                textShadow: '0 1px 3px black, 0 0 3px black' }}
              className={`absolute w-[9%] aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full border-2 text-xs font-black shadow-md touch-none cursor-grab disabled:cursor-default ${selected === i ? 'z-10 border-amber-300 ring-2 ring-amber-400' : 'border-white'}`}
              onPointerDown={e => {
                e.stopPropagation();
                setSelected(i);
                setError('');
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) place(i, e); }}
              onKeyDown={e => {
                if (!e.key.startsWith('Arrow')) return;
                e.preventDefault();
                move(i, x + (e.key === 'ArrowRight' ? 8 : e.key === 'ArrowLeft' ? -8 : 0),
                  y + (e.key === 'ArrowDown' ? 8 : e.key === 'ArrowUp' ? -8 : 0));
              }}>
              {i ? roles[i].number : 'KL'}
            </button>
          ))}
        </div>
        <p role="status" className="text-center text-xs font-semibold text-amber-200 pt-1">
          {error || (selected ? roles[selected].number + ' • ' + roles[selected].name : 'Diziliş turnuva boyunca saklanır.')}
        </p>
      </> : <p className="text-xs text-zinc-400">Hazır dizilişi kullan veya oyuncuların yerini kendin belirle.</p>}
    </section>
  );
}
