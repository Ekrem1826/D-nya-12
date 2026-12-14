import React, { useState } from 'react';
import { ArrowLeft, Search, Shuffle, X } from 'lucide-react';
import { TEAMS_DATA, Team } from '../game/constants';
import { TeamFlag } from './TeamFlag';

const normalize = (s: string) => s.toLocaleLowerCase('tr-TR').normalize('NFD')
  .replace(/[\u0300-\u036f]/g,'').replace(/ı/g, 'i').trim();

export function TeamPicker({ onBack, onSelect }: { onBack: () => void; onSelect: (team: Team) => void }) {
  const [query, setQuery] = useState('');
  const teams = TEAMS_DATA.filter(t => normalize(t.n).includes(normalize(query)));
  return <main className="ff-picker scrollable-view safe-area-container">
    <div className="max-w-3xl mx-auto px-1 pb-5">
      <header className="sticky top-0 z-10 bg-[#0a192b] rounded-2xl mb-3 p-3">
        <div className="flex items-center gap-3">
          <button onClick={onBack} aria-label="Ana menü" className="ff-picker-back grid place-items-center"><ArrowLeft size={19}/></button>
          <h1 className="text-xl font-black flex-1">Ülkeni seç</h1>
          <button disabled={!teams.length} onClick={() => onSelect(teams[Math.floor(Math.random()*teams.length)])}
            className="flex gap-1 items-center font-bold text-amber-300 text-xs min-h-11 disabled:opacity-40">
            <Shuffle size={17}/> Rastgele
          </button>
        </div>
        <div className="flex items-center gap-2 px-3 bg-[#172b42] rounded-xl mt-3">
          <Search size={17}/>
          <input type="search" aria-label="Takım ara" placeholder="Takım ara" value={query}
            onChange={e => setQuery(e.target.value)} className="flex-1 min-w-0 h-11 text-base select-text"/>
          {query && <button aria-label="Aramayı temizle" onClick={() => setQuery('')} className="h-11 px-2"><X size={17}/></button>}
        </div>
      </header>
      {!teams.length && <p className="text-sm text-center p-4">Bu isimle bir takım bulunamadı.</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {teams.map(t => <button key={t.id} onClick={() => onSelect(t)}
          className="relative overflow-hidden flex flex-col items-start rounded-2xl border border-[#2b4059] p-3 bg-[#102138] text-left hover:border-amber-300">
          <div className="flex items-center justify-between w-full mb-2">
            <TeamFlag flag={t.f} className="w-9 h-6 rounded-sm shadow"/>
            <span className="font-bold text-xs text-amber-300">Güç {t.r}</span>
          </div>
          <strong className="text-[13px]">{t.n}</strong>
          <span className="absolute right-0 bottom-0 h-1 w-1/2" style={{background:'linear-gradient(115deg, transparent 25%, '+t.c+' 25% 72%, '+t.c2+' 72%)'}}/>
        </button>)}
      </div>
    </div>
  </main>;
}
