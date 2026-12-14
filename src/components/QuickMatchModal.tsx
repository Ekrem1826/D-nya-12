/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { TEAMS_DATA } from '../game/constants.ts';
import { findTeams } from '../game/teamSearch';
import {
  CameraViewMode,
  MatchDurationMinutesOption,
  MATCH_DURATION_MINUTES_OPTIONS,
  TeamSizeOption,
} from '../game/settings.ts';
import { TeamFlag } from './TeamFlag.tsx';
import { STRINGS } from '../strings.ts';
import { X, Play, Shuffle, ArrowLeftRight, Users, Zap, Camera, Clock } from 'lucide-react';

interface QuickMatchModalProps {
  isOpen: boolean;
  mode: 'quick' | 'twoPlayer';
  initialTeamSize?: TeamSizeOption;
  initialCameraMode?: CameraViewMode;
  initialMatchDurationMinutes?: MatchDurationMinutesOption;
  onClose: () => void;
  onStartMatch: (
    homeTeamId: number,
    awayTeamId: number,
    isTwoPlayer: boolean,
    teamSize?: TeamSizeOption,
    cameraMode?: CameraViewMode,
    matchDurationMinutes?: MatchDurationMinutesOption
  ) => void;
}

export const QuickMatchModal: React.FC<QuickMatchModalProps> = ({
  isOpen,
  mode,
  initialTeamSize = 8,
  initialCameraMode = 'broadcast',
  initialMatchDurationMinutes = 3,
  onClose,
  onStartMatch,
}) => {
  const [homeTeamId, setHomeTeamId] = useState<number>(16); // Türkiye
  const [awayTeamId, setAwayTeamId] = useState<number>(3); // Brezilya
  const [activeSlot, setActiveSlot] = useState<'home' | 'away'>('home');
  const [teamSize, setTeamSize] = useState<TeamSizeOption>(initialTeamSize);
  const [matchDurationMinutes, setMatchDurationMinutes] = useState<MatchDurationMinutesOption>(
    initialMatchDurationMinutes
  );
  const [twoPlayerCamera, setTwoPlayerCamera] = useState<'fixed' | 'turntable'>(
    initialCameraMode === 'turntable' ? 'turntable' : 'fixed'
  );

  const [query, setQuery] = useState('');
  if (!isOpen) return null;

  const teams = findTeams(query);

  const isTwoPlayer = mode === 'twoPlayer';
  const homeTeam = TEAMS_DATA[homeTeamId] || TEAMS_DATA[16];
  const awayTeam = TEAMS_DATA[awayTeamId] || TEAMS_DATA[3];

  const getTeamStars = (rating: number): number => {
    return Math.max(1, Math.min(5, Math.round((rating - 62) / 7)));
  };

  const handleRandomize = () => {
    const first = Math.floor(Math.random() * TEAMS_DATA.length);
    let second = Math.floor(Math.random() * TEAMS_DATA.length);
    if (second === first) {
      second = (first + 1) % TEAMS_DATA.length;
    }
    setHomeTeamId(first);
    setAwayTeamId(second);
  };

  const handleSwap = () => {
    setHomeTeamId(awayTeamId);
    setAwayTeamId(homeTeamId);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-match-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 select-none touch-pan-y"
    >
      <div className="w-full max-w-xl max-h-[92dvh] bg-slate-900 border-2 border-slate-700 rounded-3xl p-4 sm:p-5 shadow-2xl text-slate-100 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 mb-2.5 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center border ${
                isTwoPlayer
                  ? 'bg-cyan-950/80 border-cyan-700/60 text-cyan-400'
                  : 'bg-amber-950/80 border-amber-700/60 text-amber-400'
              }`}
            >
              {isTwoPlayer ? <Users className="w-5 h-5" /> : <Zap className="w-5 h-5" />}
            </div>
            <div>
              <h2 id="quick-match-modal-title" className="text-lg font-black text-white">
                {isTwoPlayer ? STRINGS.modes.twoPlayerTitle : STRINGS.modes.quickMatchTitle}
              </h2>
              <p className="text-[11px] text-slate-400">
                {isTwoPlayer ? STRINGS.modes.twoPlayerSubtitle : STRINGS.modes.quickMatchSubtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={STRINGS.settings.close}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto scrollable-view pr-1 mb-2">
        {/* Selected Teams Matchup Banner */}
        <div className="bg-slate-950/90 p-3 rounded-2xl border border-slate-800 mb-2.5 shrink-0">
          <div className="grid grid-cols-2 gap-2.5">
            {(['home', 'away'] as const).map(slot => {
              const team = slot === 'home' ? homeTeam : awayTeam;
              const selected = activeSlot === slot;
              return (
                <button key={slot} type="button" aria-pressed={selected}
                  onClick={() => { setActiveSlot(slot); setQuery(''); }}
                  className={`rounded-xl border px-1.5 py-2 flex flex-col justify-center items-center gap-1 min-w-0 cursor-pointer ${
                    selected ? 'bg-sky-950 border-sky-300 ring-2 ring-sky-400/30' : 'bg-slate-900 border-slate-700'
                  }`}>
                  <span className="text-[11px] text-sky-200 font-bold">
                    {slot === 'home' ? STRINGS.modes.selectHomeTeam : STRINGS.modes.selectAwayTeam}
                  </span>
                  <span className="text-[13px] font-black text-white leading-tight">{team.n}</span>
                  <span className="flex items-center gap-2 text-[11px] text-amber-300 font-bold">
                    <TeamFlag flag={team.f} className="w-6 h-4 shrink-0" /> Güç {team.r}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 mt-2">
            <button
              type="button"
              onClick={handleSwap}
              className="flex-1 min-h-[40px] py-1.5 px-1 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-bold text-slate-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-emerald-400" />
              {STRINGS.modes.swapTeams}
            </button>
            <button
              type="button"
              onClick={handleRandomize}
              className="flex-1 min-h-[40px] py-1.5 px-1 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-bold text-slate-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5 text-amber-400" />
              {STRINGS.modes.randomTeams}
            </button>
          </div>

          {/* Pre-Match Squad Size (5v5..8v8), Match Duration (3, 5, 7, 10 dk) & 2P Camera Behavior Selector */}
          <div className="mt-2.5 pt-2.5 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                <Users className="w-3 h-3 text-emerald-400" />
                <span>Takım boyutu</span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {([5, 6, 7, 8] as TeamSizeOption[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setTeamSize(sz)}
                    className={`min-h-[36px] py-1.5 rounded-lg text-xs font-black border transition-all cursor-pointer ${
                      teamSize === sz
                        ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {sz}v{sz}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                <Clock className="w-3 h-3 text-amber-400" />
                <span>Maç Süresi</span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {MATCH_DURATION_MINUTES_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setMatchDurationMinutes(mins)}
                    className={`min-h-[36px] py-1.5 rounded-lg text-xs font-black border transition-all cursor-pointer ${
                      matchDurationMinutes === mins
                        ? 'bg-amber-400 text-slate-950 border-amber-200'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {mins} dk
                  </button>
                ))}
              </div>
            </div>

            {isTwoPlayer && (
              <div className="sm:col-span-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                  <Camera className="w-3 h-3 text-cyan-400" />
                  <span>Kamera Davranışı</span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => setTwoPlayerCamera('fixed')}
                    className={`min-h-[36px] py-1.5 px-2 rounded-lg text-[11px] font-black border transition-all cursor-pointer ${
                      twoPlayerCamera === 'fixed'
                        ? 'bg-cyan-400 text-slate-950 border-cyan-200'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    Sabit Açı
                  </button>
                  <button
                    type="button"
                    onClick={() => setTwoPlayerCamera('turntable')}
                    className={`min-h-[36px] py-1.5 px-2 rounded-lg text-[11px] font-black border transition-all cursor-pointer ${
                      twoPlayerCamera === 'turntable'
                        ? 'bg-cyan-400 text-slate-950 border-cyan-200'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    180° döndür
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          aria-label="Takım ara" placeholder={activeSlot === 'home' ? 'Ev sahibi takımını ara' : 'Rakip takım ara'}
          className="w-full min-h-11 rounded-xl border border-slate-700 px-3 bg-slate-950/70 text-base select-text placeholder:text-sm placeholder:text-slate-400 mb-2"/>
        {!teams.length && <p role="status" className="p-2 text-sm text-slate-300">Takım bulunamadı.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pr-1 mb-3">
          {teams.map((t) => {
            const isSelected =
              (activeSlot === 'home' && t.id === homeTeamId) ||
              (activeSlot === 'away' && t.id === awayTeamId);
            const stars = getTeamStars(t.r);

            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setQuery('');
                  if (activeSlot === 'home') {
                    if (t.id === awayTeamId) setAwayTeamId(homeTeamId);
                    setHomeTeamId(t.id);
                    setActiveSlot('away');
                  } else {
                    if (t.id === homeTeamId) setHomeTeamId(awayTeamId);
                    setAwayTeamId(t.id);
                  }
                }}
                className={`min-h-[50px] p-2 rounded-xl border text-left transition-all flex items-center gap-2 cursor-pointer ${
                  isSelected
                    ? 'bg-emerald-950/70 border-emerald-500 font-bold'
                    : 'bg-slate-950/70 border-slate-800 hover:border-slate-600'
                }`}
              >
                <TeamFlag flag={t.f} className="w-6 h-4.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <span className="text-xs font-bold text-white leading-tight block">{t.n}</span>
                  <span className="text-[11px] text-amber-400 block">
                    {'★'.repeat(stars)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        </div>
        {/* Start CTA */}
        <button
          type="button"
          onClick={() =>
            onStartMatch(
              homeTeamId,
              awayTeamId,
              isTwoPlayer,
              teamSize,
              isTwoPlayer
                ? twoPlayerCamera === 'turntable'
                  ? 'turntable'
                  : 'broadcast'
                : undefined,
              matchDurationMinutes
            )
          }
          className="w-full shrink-0 min-h-[48px] py-3.5 rounded-2xl bg-amber-300 hover:bg-amber-200 font-black text-base text-zinc-950 shadow-lg shadow-amber-950/30 transition-all flex items-center justify-center gap-2 shrink-0 cursor-pointer"
        >
          <Play className="w-5 h-5 fill-current" />
          {STRINGS.modes.startMatchBtn}
        </button>
      </div>
    </div>
  );
};
