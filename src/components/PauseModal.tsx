import React, { useState, useEffect } from 'react';
import {
  Volume2,
  VolumeX,
  Smartphone,
  RotateCcw,
  Home,
  Play,
  Settings2,
  Sparkles,
  Camera,
  HelpCircle,
  Users,
  Gauge,
  Sun,
  Monitor,
  Maximize2,
  Minimize2,
  Clock,
} from 'lucide-react';
import {
  GameSettings,
  GraphicsQuality,
  MATCH_DURATION_MINUTES_OPTIONS,
} from '../game/settings';
import { DIFFICULTY_NAMES } from '../game/constants';

interface PauseModalProps {
  settings: GameSettings;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
  onResume: () => void;
  onRestart: () => void;
  onQuitToMenu: () => void;
  standalone?: boolean;
  onChangeFormation?: () => void;
  onOpenTutorial?: () => void;
  onOpenSubstitutions?: () => void;
  subsRemaining?: number;
  teamName: string;
  oppName: string;
  score: [number, number];
}

export const PauseModal: React.FC<PauseModalProps> = ({
  settings,
  onUpdateSettings,
  onResume,
  onRestart,
  onQuitToMenu,
  standalone,
  onChangeFormation,
  onOpenTutorial,
  onOpenSubstitutions,
  subsRemaining = 3,
  teamName,
  oppName,
  score,
}) => {
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Ignore fullscreen errors on restricted mobile WebViews
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 touch-pan-y animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label="Oyun Duraklatıldı"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto touch-pan-y scrollable-view bg-slate-900 border-2 border-slate-700 rounded-2xl shadow-2xl text-white">
        {/* Header */}
        <div className="bg-slate-950/80 px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-amber-400">
              Oyun Duraklatıldı
            </div>
            <h2 className="text-lg font-black tracking-tight text-white">Maç menüsü</h2>
          </div>
          <div className="bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-lg text-right">
            <div className="text-[10px] text-slate-400 font-bold">
              {teamName} vs {oppName}
            </div>
            <div className="text-base font-black text-amber-400 font-mono leading-tight">
              {score[0]} - {score[1]}
            </div>
          </div>
        </div>

        <details className="ff-pause-options mx-4 my-3">
          <summary className="cursor-pointer rounded-xl bg-slate-800 p-3 font-bold text-sm text-sky-100">
            Görüntü, ses ve oyun ayarları
          </summary>
          <div className="py-3 space-y-2.5">
          {/* Graphics Quality Selector */}
          <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Monitor className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-bold text-slate-200">
                  Grafik kalitesi
                </span>
              </div>
              {document.fullscreenEnabled && <button
                onClick={toggleFullscreen}
                className={`px-2 py-0.5 rounded-md text-[10px] font-black flex items-center gap-1 border transition-all cursor-pointer ${
                  isFullscreen
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3 h-3" />
                    Tam Ekran Kapat
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3 h-3" />
                    Tam Ekran
                  </>
                )}
              </button>}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'low', label: 'Düşük (Akıcı)' },
                  { id: 'medium', label: 'Orta (Dengeli)' },
                  { id: 'high', label: 'Yüksek (Ultra)' },
                ] as { id: GraphicsQuality; label: string }[]
              ).map((gq) => (
                <button
                  key={gq.id}
                  onClick={() => onUpdateSettings({ graphicsQuality: gq.id })}
                  className={`py-2 px-1.5 rounded-lg text-[10px] font-black transition-all cursor-pointer border ${
                    (settings.graphicsQuality || 'medium') === gq.id
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300 shadow-sm'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {gq.label}
                </button>
              ))}
            </div>
          </div>

          {/* Match Duration Selector */}
          {standalone && (
            <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5">
              <div className="flex items-center gap-2 mb-2">
                <Clock className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-slate-200">
                  Maç süresi · Sonraki maçta veya yeniden başlatınca
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {MATCH_DURATION_MINUTES_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    onClick={() => onUpdateSettings({ matchDurationMinutes: mins })}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-black transition-all cursor-pointer border ${
                      (settings.matchDurationMinutes || 3) === mins
                        ? 'bg-amber-500/20 border-amber-400 text-amber-300 shadow-sm'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mins} dk
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Camera Mode Selector */}
          <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5">
            <div className="flex items-center gap-2 mb-2">
              <Camera className="w-4 h-4 text-sky-400" />
              <span className="text-xs font-bold text-slate-200">
                Kamera açısı
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'tactical', label: 'Taktik (Tam Saha)' },
                  { id: 'broadcast', label: '3D TV Yayın' },
                  { id: 'follow', label: 'Yakın Takip' },
                  { id: 'action', label: 'Kale Arkası' },
                  { id: 'topdown', label: 'Kuşbakışı 2.5D' },
                  { id: 'turntable', label: 'Karşılıklı 180°' },
                ] as const
              ).map((cam) => (
                <button
                  key={cam.id}
                  onClick={() => onUpdateSettings({ cameraMode: cam.id })}
                  className={`py-2 px-1.5 rounded-lg text-[10px] font-black transition-all cursor-pointer border ${
                    settings.cameraMode === cam.id
                      ? 'bg-sky-500/20 border-sky-400 text-sky-300 shadow-sm'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cam.label}
                </button>
              ))}
            </div>
          </div>

          {/* Difficulty Selector */}
          {standalone && (
            <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5">
              <div className="flex items-center gap-2 mb-2">
                <Gauge className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-slate-200">Bot zorluğu</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[0, 1, 2].map((diffIdx) => (
                  <button
                    key={diffIdx}
                    onClick={() => onUpdateSettings({ difficulty: diffIdx })}
                    className={`py-2 px-2 rounded-lg text-[11px] font-black transition-all cursor-pointer border ${
                      settings.difficulty === diffIdx
                        ? 'bg-amber-500/20 border-amber-400 text-amber-300 shadow-sm'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {DIFFICULTY_NAMES[diffIdx]}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Stadium Time Selector */}
          <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5">
            <div className="flex items-center gap-2 mb-2">
              <Sun className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-bold text-slate-200">Stadyum Atmosferi</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'day', label: '☀️ Gündüz' },
                  { id: 'dusk', label: '🌅 Akşamüstü' },
                  { id: 'night', label: '🌙 Gece' },
                ] as const
              ).map((tm) => (
                <button
                  key={tm.id}
                  onClick={() => onUpdateSettings({ stadiumTime: tm.id })}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-black transition-all cursor-pointer border ${
                    settings.stadiumTime === tm.id
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300 shadow-sm'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tm.label}
                </button>
              ))}
            </div>
          </div>

          {/* Sound / Crowd / Vibration toggles */}
          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={() => onUpdateSettings({ soundEnabled: !settings.soundEnabled })}
              className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 cursor-pointer transition-all ${
                settings.soundEnabled
                  ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                  : 'bg-slate-950/60 border-slate-800 text-slate-500'
              }`}
            >
              {settings.soundEnabled ? (
                <Volume2 className="w-4 h-4" />
              ) : (
                <VolumeX className="w-4 h-4" />
              )}
              <span className="text-[11px] font-bold">Ses & Düdük</span>
              <span className="text-[9px] font-black uppercase">
                {settings.soundEnabled ? 'AÇIK' : 'KAPALI'}
              </span>
            </button>

            <button
              onClick={() => onUpdateSettings({ musicEnabled: !settings.musicEnabled })}
              className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 cursor-pointer transition-all ${
                settings.musicEnabled
                  ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                  : 'bg-slate-950/60 border-slate-800 text-slate-500'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span className="text-[11px] font-bold">Stadyum Sesi</span>
              <span className="text-[9px] font-black uppercase">
                {settings.musicEnabled ? 'AÇIK' : 'KAPALI'}
              </span>
            </button>

            <button
              onClick={() => onUpdateSettings({ vibrationEnabled: !settings.vibrationEnabled })}
              className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 cursor-pointer transition-all ${
                settings.vibrationEnabled
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                  : 'bg-slate-950/60 border-slate-800 text-slate-500'
              }`}
            >
              <Smartphone className="w-4 h-4" />
              <span className="text-[11px] font-bold">Titreşim</span>
              <span className="text-[9px] font-black uppercase">
                {settings.vibrationEnabled ? 'AÇIK' : 'KAPALI'}
              </span>
            </button>
          </div>
        </div>

        </details>

        {/* Action Buttons */}
        <div className="px-4 pb-4 space-y-2">
          <button
            onClick={onResume}
            className="w-full py-3 bg-amber-300 hover:bg-amber-200 active:scale-[0.99] text-slate-950 font-black rounded-xl text-sm flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            MAÇA DEVAM ET
          </button>

          <div className="grid grid-cols-2 gap-2">
            {onOpenSubstitutions && (
              <button
                onClick={onOpenSubstitutions}
                className="py-2.5 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 border border-slate-700 transition-all cursor-pointer"
              >
                <Users className="w-4 h-4" />
                Oyuncu Değiştir ({subsRemaining})
              </button>
            )}
            {onChangeFormation && (
              <button
                onClick={onChangeFormation}
                className="py-2.5 bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 border border-slate-700 transition-all cursor-pointer"
              >
                <Settings2 className="w-4 h-4" />
                Diziliş & Taktik
              </button>
            )}
          </div>

          {onOpenTutorial && (
            <button
              onClick={onOpenTutorial}
              className="w-full py-2.5 bg-slate-800/80 hover:bg-slate-700 text-sky-300 font-bold rounded-xl text-xs flex items-center justify-center gap-2 border border-slate-700 transition-all cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" />
              Nasıl oynanır?
            </button>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              onClick={onRestart}
              className="py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 border border-slate-700 transition-all cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Yeniden Başlat
            </button>
            <button
              onClick={onQuitToMenu}
              className="py-2.5 bg-red-950/70 hover:bg-red-900/80 text-red-200 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 border border-red-800/60 transition-all cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" />
              {standalone ? 'Ana menü' : 'Turnuva Menüsü'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
