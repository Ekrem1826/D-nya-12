/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Trophy, Flame, RotateCcw } from 'lucide-react';
import { Team } from '../game/constants.ts';
import { STRINGS } from '../strings.ts';
import { TeamFlag } from './TeamFlag.tsx';

export interface GoalRecord {
  teamIndex: number; // 0: MyTeam, 1: OppTeam
  playerName: string;
  jerseyNumber: number;
  minute: string;
}

export interface MatchSummaryStats {
  shotsA: number;
  shotsB: number;
  passesA: number;
  passesB: number;
  savesA: number;
  savesB: number;
  possessionA: number;
  possessionB: number;
  goalsList: GoalRecord[];
  mvpName: string;
  mvpTeamName: string;
  mvpReason: string;
}

export type MatchStats = MatchSummaryStats;

export interface MatchSummaryPayload {
  myScore: number;
  oppScore: number;
  penaltyScore?: [number, number];
  stats: MatchSummaryStats;
}

interface MatchSummaryModalProps {
  summaryData: MatchSummaryPayload | null;
  myTeam: Team;
  oppTeam: Team;
  isTwoPlayer: boolean;
  onRematch?: () => void;
  onFinish: (
    myScore: number,
    oppScore: number,
    stats: MatchSummaryStats,
    penaltyScore?: [number, number]
  ) => void;
}

export const MatchSummaryModal: React.FC<MatchSummaryModalProps> = ({
  summaryData,
  myTeam,
  oppTeam,
  isTwoPlayer,
  onRematch,
  onFinish,
}) => {
  if (!summaryData) return null;

  const totalPoss = Math.max(
    1,
    summaryData.stats.possessionA + summaryData.stats.possessionB
  );
  const possA = Math.round((summaryData.stats.possessionA / totalPoss) * 100);
  const possB = 100 - possA;

  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/85 backdrop-blur-md z-40 p-4 overflow-y-auto touch-pan-y">
      <div className="w-full max-w-md bg-zinc-900 border-2 border-zinc-700 rounded-2xl p-5 text-white shadow-2xl my-auto">
        <div className="text-center mb-3">
          <div className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-widest text-amber-400 bg-amber-500/10 px-3 py-1 rounded-lg border border-amber-500/20 mb-1.5">
            <Trophy className="w-3.5 h-3.5" /> MAÇ SONU ÖZETİ
          </div>
          <div className="flex items-center justify-center gap-3 mt-1">
            <div className="text-right flex-1">
              <div className="text-sm font-black text-white inline-flex items-center justify-end gap-1.5">
                <TeamFlag flag={myTeam.f} className="w-5 h-3.5" />
                <span>{myTeam.n}</span>
              </div>
            </div>
            <div className="text-3xl font-black text-amber-400 font-mono px-3 py-1 bg-zinc-950 rounded-xl border border-zinc-800">
              {summaryData.myScore} - {summaryData.oppScore}
            </div>
            <div className="text-left flex-1">
              <div className="text-sm font-black text-white inline-flex items-center justify-start gap-1.5">
                <span>{oppTeam.n}</span>
                <TeamFlag flag={oppTeam.f} className="w-5 h-3.5" />
              </div>
            </div>
          </div>
          {summaryData.penaltyScore && (
            <div className="text-xs font-bold text-emerald-400 mt-1">
              Penaltılar: {summaryData.penaltyScore[0]} - {summaryData.penaltyScore[1]}
            </div>
          )}
        </div>

        {/* Goalscorers List */}
        <div className="bg-zinc-950/90 border border-zinc-800 rounded-xl p-2.5 mb-3">
          <div className="text-[10px] font-black uppercase tracking-wider text-zinc-400 mb-1 text-center">
            ⚽ Gol Atanlar
          </div>
          {summaryData.stats.goalsList.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-1">
              Gol sesi çıkmadı (0 - 0)
            </div>
          ) : (
            <div className="max-h-24 overflow-y-auto space-y-1">
              {summaryData.stats.goalsList.map((gRec, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between text-xs px-2 py-0.5 rounded bg-zinc-900/80"
                >
                  <span
                    className={`font-bold ${
                      gRec.teamIndex === 0 ? 'text-amber-300' : 'text-red-300'
                    }`}
                  >
                    ⚽ {gRec.jerseyNumber} {gRec.playerName}
                  </span>
                  <span className="text-[11px] font-mono text-zinc-400">
                    {gRec.teamIndex === 0 ? myTeam.n : oppTeam.n} • {gRec.minute}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Match Statistics */}
        <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-2 mb-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-black text-amber-400">%{possA}</span>
            <span className="text-zinc-400 font-semibold">Topla Oynama</span>
            <span className="font-black text-zinc-300">%{possB}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="font-black text-amber-400">{summaryData.stats.shotsA}</span>
            <span className="text-zinc-400 font-semibold">Toplam Şut / Hamle</span>
            <span className="font-black text-zinc-300">{summaryData.stats.shotsB}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="font-black text-emerald-400">{summaryData.stats.passesA}</span>
            <span className="text-zinc-400 font-semibold">Başarılı Pas</span>
            <span className="font-black text-zinc-300">{summaryData.stats.passesB}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="font-black text-sky-400">{summaryData.stats.savesA}</span>
            <span className="text-zinc-400 font-semibold">Kaleci Kurtarışı</span>
            <span className="font-black text-zinc-300">{summaryData.stats.savesB}</span>
          </div>
        </div>

        {/* MVP (Maçın Yıldızı) Card */}
        <div className="bg-gradient-to-r from-amber-500/15 via-amber-400/10 to-zinc-900 border border-amber-500/40 rounded-xl p-2.5 mb-4 flex items-center justify-between">
          <div>
            <div className="text-[10px] font-black uppercase tracking-wider text-amber-400">
              ⭐ MAÇIN YILDIZI (MVP)
            </div>
            <div className="text-sm font-black text-white">
              {summaryData.stats.mvpName}{' '}
              <span className="text-xs font-bold text-zinc-400">
                ({summaryData.stats.mvpTeamName})
              </span>
            </div>
            <div className="text-[11px] text-amber-200/90 font-semibold">
              {summaryData.stats.mvpReason}
            </div>
          </div>
          <Trophy className="w-7 h-7 text-amber-400 shrink-0" />
        </div>

        {/* Action Buttons: In 2P mode, show both RÖVANŞ OYNA and ANA MENÜYE DÖN */}
        <div className={isTwoPlayer && onRematch ? 'grid grid-cols-2 gap-2.5' : 'block'}>
          {isTwoPlayer && onRematch && (
            <button
              type="button"
              onClick={onRematch}
              className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-black rounded-xl text-sm shadow-lg transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              {STRINGS.matchHud.rematchBtn}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onFinish(
                summaryData.myScore,
                summaryData.oppScore,
                summaryData.stats,
                summaryData.penaltyScore
              )
            }
            className="w-full py-3.5 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black rounded-xl text-sm shadow-lg transition-all cursor-pointer flex items-center justify-center gap-2"
          >
            <Flame className="w-4 h-4 fill-current" />
            {isTwoPlayer ? STRINGS.matchHud.returnToMenuBtn : STRINGS.matchHud.advanceTournamentBtn}
          </button>
        </div>
      </div>
    </div>
  );
};
