/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import {
  PlayerAttributes,
  SubstituteOption,
  Team,
  getFictionalPlayerName,
} from '../game/constants.ts';
import { TeamFlag } from './TeamFlag.tsx';

export interface PlayerMatchSlot {
  name: string;
  number: number;
  shortName: string;
  roleTitle: string;
  stamina: number; // 0..100
  goals: number;
  passes: number;
  saves: number;
  subbedIn?: boolean;
  statsBonus?: Partial<PlayerAttributes>;
}

interface SubstitutionModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTeam: Team;
  activeSlots: PlayerMatchSlot[];
  subOutSlotIdx: number;
  onSelectSubOutSlot: (slotIdx: number) => void;
  benchSubOptions: SubstituteOption[];
  usedSubIds: number[];
  subsRemaining: number;
  onSubstitute: (subOpt: SubstituteOption) => void;
}

export const SubstitutionModal: React.FC<SubstitutionModalProps> = ({
  isOpen,
  onClose,
  activeTeam,
  activeSlots,
  subOutSlotIdx,
  onSelectSubOutSlot,
  benchSubOptions,
  usedSubIds,
  subsRemaining,
  onSubstitute,
}) => {
  if (!isOpen) return null;

  const selectedOutSlot = activeSlots[subOutSlotIdx];

  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/80 backdrop-blur-md z-50 p-4 overflow-y-auto touch-pan-y">
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto touch-pan-y scrollable-view bg-zinc-900 border-2 border-emerald-500 rounded-2xl p-4 text-white shadow-2xl">
        <div className="flex items-center justify-between mb-3">
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest text-emerald-400 flex items-center gap-1.5">
              <TeamFlag flag={activeTeam.f} className="w-4 h-3" />
              <span>{activeTeam.n} • KONDİSYON & TAKTİK HAMLE</span>
            </div>
            <h3 className="text-base font-black">
              OYUNCU DEĞİŞİKLİĞİ ({subsRemaining} Hak Kaldı)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-bold text-zinc-400 hover:text-white px-2.5 py-1 bg-zinc-800 rounded-lg cursor-pointer"
          >
            Kapat
          </button>
        </div>

        <div className="mb-3">
          <div className="text-[11px] font-bold text-zinc-300 mb-1.5">
            1. Sahadan Çıkacak Oyuncuyu Seçin:
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {activeSlots.slice(1).map((slot, i) => {
              const actualIdx = i + 1;
              const isSelected = subOutSlotIdx === actualIdx;
              return (
                <button
                  type="button"
                  key={actualIdx}
                  onClick={() => onSelectSubOutSlot(actualIdx)}
                  className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-amber-500/20 border-amber-400 text-white'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-black">
                    <span>
                      {slot.number} {slot.shortName}
                    </span>
                    <span
                      className={
                        slot.stamina > 70
                          ? 'text-emerald-400'
                          : slot.stamina > 45
                          ? 'text-amber-400'
                          : 'text-red-400'
                      }
                    >
                      %{Math.round(slot.stamina)}
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold truncate mt-0.5">{slot.name}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-[11px] font-bold text-zinc-300 mb-1.5">
            2. Oyuna Girecek Yedek Futbolcuyu Seçin (%100 Kondisyon):
          </div>
          <div className="space-y-1.5">
            {benchSubOptions.map((subOpt) => {
              const used = usedSubIds.includes(subOpt.subId);
              const isCompatibleRole = subOpt.targetRoleIndices.includes(subOutSlotIdx);
              const compatibleSlotsText = subOpt.targetRoleIndices
                .map((idx) => activeSlots[idx])
                .filter(Boolean)
                .map((s) => `${s.number} ${s.shortName}`)
                .join(', ');
              const bonusParts: string[] = [];
              if (subOpt.statsBonus.speed) bonusParts.push(`+${subOpt.statsBonus.speed} Hız`);
              if (subOpt.statsBonus.shoot) bonusParts.push(`+${subOpt.statsBonus.shoot} Şut`);
              if (subOpt.statsBonus.pass) bonusParts.push(`+${subOpt.statsBonus.pass} Pas`);
              if (subOpt.statsBonus.defense) bonusParts.push(`+${subOpt.statsBonus.defense} Savunma`);
              const bName = getFictionalPlayerName(activeTeam.id, 8 + subOpt.subId);
              const isDisabled = used || subsRemaining <= 0 || !isCompatibleRole;

              return (
                <button
                  type="button"
                  key={subOpt.subId}
                  disabled={isDisabled}
                  onClick={() => {
                    if (isCompatibleRole) {
                      onSubstitute(subOpt);
                    }
                  }}
                  className={`w-full p-2.5 rounded-xl border flex items-center justify-between gap-2 transition-all ${
                    used || subsRemaining <= 0
                      ? 'bg-zinc-950/40 border-zinc-800/50 text-zinc-600 cursor-not-allowed'
                      : !isCompatibleRole
                      ? 'bg-zinc-950/70 border-amber-500/30 text-zinc-400 cursor-not-allowed'
                      : 'bg-zinc-950 hover:bg-emerald-500/15 border-zinc-800 hover:border-emerald-400 text-white cursor-pointer'
                  }`}
                >
                  <div className="text-left min-w-0 flex-1">
                    <div className="text-xs font-black truncate">
                      {subOpt.number} {bName}{' '}
                      <span className="text-[10px] text-emerald-400 font-bold">
                        ({subOpt.roleLabel})
                      </span>
                    </div>
                    <div className="text-[10px] text-zinc-400 font-semibold">
                      ⚡ %100 Kondisyon • {bonusParts.join(' • ')}
                    </div>
                    {!used && !isCompatibleRole && (
                      <div className="text-[10px] text-amber-400 font-bold mt-0.5">
                        ⚠️ {selectedOutSlot ? `${selectedOutSlot.number} ${selectedOutSlot.shortName}` : 'Seçili mevki'} ile uyumsuz (Uygun: {compatibleSlotsText})
                      </div>
                    )}
                  </div>
                  <span
                    className={`text-[10px] font-black px-2.5 py-1 rounded-lg shrink-0 ${
                      used
                        ? 'bg-zinc-800 text-zinc-500'
                        : !isCompatibleRole
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-emerald-500 text-zinc-950'
                    }`}
                  >
                    {used ? 'OYUNDA' : !isCompatibleRole ? 'MEVKİ UYUMSUZ' : 'OYUNA AL'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
