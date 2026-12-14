/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  Volume2,
  VolumeX,
  Music,
  Shield,
  Sparkles,
  X,
  Crosshair,
  Sun,
  Sunset,
  Moon,
  Video,
  Monitor,
} from 'lucide-react';
import {
  GameSettings,
  StadiumTimeOfDay,
  CameraViewMode,
  GraphicsQuality,
  loadSettings,
  saveSettings,
  subscribeSettings,
} from '../game/settings';
import { DIFFICULTY_NAMES } from '../game/constants';
import { playSelect } from '../game/sound';

interface SettingsModalProps {
  isOpen?: boolean;
  settings?: GameSettings;
  onUpdate?: (newSettings: GameSettings) => void;
  onClose: () => void;
}

const STADIUM_TIMES: { id: StadiumTimeOfDay; label: string; icon: React.ReactNode }[] = [
  { id: 'day', label: 'Gündüz', icon: <Sun className="w-3.5 h-3.5" /> },
  { id: 'dusk', label: 'Akşam', icon: <Sunset className="w-3.5 h-3.5" /> },
  { id: 'night', label: 'Gece', icon: <Moon className="w-3.5 h-3.5" /> },
];

const GRAPHICS_QUALITIES: { id: GraphicsQuality; label: string }[] = [
  { id: 'low', label: 'Düşük' },
  { id: 'medium', label: 'Orta' },
  { id: 'high', label: 'Yüksek' },
];

const CAMERA_MODES: { id: CameraViewMode; label: string }[] = [
  { id: 'tactical', label: 'Geniş Saha' },
  { id: 'broadcast', label: '3D Yayın' },
  { id: 'follow', label: 'Yakın Takip' },
  { id: 'action', label: 'Kale Arkası' },
  { id: 'topdown', label: 'Kuşbakışı 2.5D' },
  { id: 'turntable', label: 'Karşılıklı 180°' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen = true,
  settings: propSettings,
  onUpdate,
  onClose,
}) => {
  const [localSettings, setLocalSettings] = useState<GameSettings>(() =>
    propSettings || loadSettings()
  );

  useEffect(() => {
    if (propSettings) {
      setLocalSettings(propSettings);
    }
    return subscribeSettings((next) => {
      setLocalSettings(next);
    });
  }, [propSettings]);

  if (!isOpen) return null;

  const applyChange = (partial: Partial<GameSettings>) => {
    const updated = saveSettings(partial);
    setLocalSettings(updated);
    onUpdate?.(updated);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 animate-fade-in">
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#161a14] border border-white/15 rounded-3xl p-6 shadow-2xl text-white">
        <div className="flex items-center justify-between mb-5 pb-3 border-b border-white/10">
          <h2 className="text-xl font-black tracking-wider uppercase text-amber-400">
            Oyun ve 3D Stadyum Ayarları
          </h2>
          <button
            onClick={() => {
              playSelect();
              onClose();
            }}
            className="p-2 rounded-full bg-white/5 hover:bg-white/15 text-white/70 hover:text-white transition"
            aria-label="Kapat"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3.5">
          {/* Graphics Quality */}
          <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-2.5">
            <div className="flex items-center gap-3">
              <Monitor className="w-5 h-5 text-emerald-400" />
              <div>
                <div className="font-bold text-sm">Grafik Kalitesi</div>
                <div className="text-xs text-white/60">
                  Çözünürlük, gölge haritası ve tribün animasyon yoğunluğu
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {GRAPHICS_QUALITIES.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    playSelect();
                    applyChange({ graphicsQuality: item.id });
                  }}
                  className={`py-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition border ${
                    (localSettings.graphicsQuality || 'medium') === item.id
                      ? 'bg-emerald-500 text-black border-emerald-300 shadow-lg shadow-emerald-500/20'
                      : 'bg-white/5 text-white/70 border-white/10 hover:bg-white/10'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {/* Sound Effects Toggle */}
          <div className="flex items-center justify-between p-3.5 rounded-2xl bg-white/5 border border-white/10">
            <div className="flex items-center gap-3">
              {localSettings.soundEnabled ? (
                <Volume2 className="w-5 h-5 text-emerald-400" />
              ) : (
                <VolumeX className="w-5 h-5 text-rose-400" />
              )}
              <div>
                <div className="font-bold text-sm">Ses Efektleri (SFX)</div>
                <div className="text-xs text-white/60">
                  Şut, çim yuvarlanma, direk, ağ ve düdük sesleri
                </div>
              </div>
            </div>
            <button
              onClick={() => {
                const nextVal = !localSettings.soundEnabled;
                applyChange({ soundEnabled: nextVal });
                if (nextVal) playSelect();
              }}
              className={`px-4 py-1.5 rounded-xl font-bold text-xs transition ${
                localSettings.soundEnabled
                  ? 'bg-emerald-500 text-black shadow-lg shadow-emerald-500/20'
                  : 'bg-white/10 text-white/60'
              }`}
            >
              {localSettings.soundEnabled ? 'AÇIK' : 'KAPALI'}
            </button>
          </div>

          {/* Music & Crowd Ambience Toggle */}
          <div className="flex items-center justify-between p-3.5 rounded-2xl bg-white/5 border border-white/10">
            <div className="flex items-center gap-3">
              <Music
                className={`w-5 h-5 ${
                  localSettings.musicEnabled ? 'text-amber-400' : 'text-white/40'
                }`}
              />
              <div>
                <div className="font-bold text-sm">Müzik & Stadyum Atmosferi</div>
                <div className="text-xs text-white/60">
                  Taraftar tezahüratları ve gol müziği
                </div>
              </div>
            </div>
            <button
              onClick={() => {
                playSelect();
                applyChange({ musicEnabled: !localSettings.musicEnabled });
              }}
              className={`px-4 py-1.5 rounded-xl font-bold text-xs transition ${
                localSettings.musicEnabled
                  ? 'bg-amber-400 text-black shadow-lg shadow-amber-400/20'
                  : 'bg-white/10 text-white/60'
              }`}
            >
              {localSettings.musicEnabled ? 'AÇIK' : 'KAPALI'}
            </button>
          </div>

          {/* Stadium Lighting / Time of Day */}
          <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-2.5">
            <div className="flex items-center gap-3">
              <Sun className="w-5 h-5 text-amber-400" />
              <div>
                <div className="font-bold text-sm">3D Stadyum Atmosferi</div>
                <div className="text-xs text-white/60">
                  Gündüz güneşi, akşam kızıllığı veya gece projektörleri
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {STADIUM_TIMES.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    playSelect();
                    applyChange({ stadiumTime: item.id });
                  }}
                  className={`py-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition border ${
                    localSettings.stadiumTime === item.id
                      ? 'bg-amber-400 text-black border-amber-300 shadow-lg shadow-amber-400/20'
                      : 'bg-white/5 text-white/70 border-white/10 hover:bg-white/10'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* 3D Camera Mode */}
          <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-2.5">
            <div className="flex items-center gap-3">
              <Video className="w-5 h-5 text-sky-400" />
              <div>
                <div className="font-bold text-sm">3D Kamera Perspektifi</div>
                <div className="text-xs text-white/60">
                  Sahayı görme açısı ve top takip dinamikleri
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {CAMERA_MODES.map((cam) => (
                <button
                  key={cam.id}
                  onClick={() => {
                    playSelect();
                    applyChange({ cameraMode: cam.id });
                  }}
                  className={`py-2 rounded-xl font-bold text-xs transition border ${
                    localSettings.cameraMode === cam.id
                      ? 'bg-sky-400 text-black border-sky-300 shadow-lg shadow-sky-400/20'
                      : 'bg-white/5 text-white/70 border-white/10 hover:bg-white/10'
                  }`}
                >
                  {cam.label}
                </button>
              ))}
            </div>
          </div>

          {/* Pass Gameplay Mode Toggle */}
          <div className="flex items-center justify-between p-3.5 rounded-2xl bg-white/5 border border-white/10">
            <div className="flex items-center gap-3">
              <Sparkles className="w-5 h-5 text-amber-400" />
              <div>
                <div className="font-bold text-sm">Paslı Oyun Modu</div>
                <div className="text-xs text-white/60">
                  Açıkken kendi oyuncuna giden toplarda pas ve ekstra hamle hakkı kazanılır
                </div>
              </div>
            </div>
            <button
              onClick={() => {
                playSelect();
                applyChange({ passEnabled: !localSettings.passEnabled });
              }}
              className={`px-4 py-1.5 rounded-xl font-bold text-xs transition ${
                localSettings.passEnabled
                  ? 'bg-emerald-500 text-black shadow-lg shadow-emerald-500/20'
                  : 'bg-white/10 text-white/60'
              }`}
            >
              {localSettings.passEnabled ? 'AÇIK' : 'KAPALI'}
            </button>
          </div>

          {/* Shot Direction Indicator Toggle */}
          <div className="flex items-center justify-between p-3.5 rounded-2xl bg-white/5 border border-white/10">
            <div className="flex items-center gap-3">
              <Crosshair className="w-5 h-5 text-cyan-400" />
              <div>
                <div className="font-bold text-sm">Vuruş Yönü Göstergesi</div>
                <div className="text-xs text-white/60">
                  Nişan alırken oyuncunun ve topun gideceği yönü göster
                </div>
              </div>
            </div>
            <button
              onClick={() => {
                playSelect();
                applyChange({ aimGuideEnabled: !localSettings.aimGuideEnabled });
              }}
              className={`px-4 py-1.5 rounded-xl font-bold text-xs transition ${
                localSettings.aimGuideEnabled
                  ? 'bg-emerald-500 text-black shadow-lg shadow-emerald-500/20'
                  : 'bg-white/10 text-white/60'
              }`}
            >
              {localSettings.aimGuideEnabled ? 'AÇIK' : 'KAPALI'}
            </button>
          </div>

          {/* Default Difficulty */}
          <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-2.5">
            <div className="flex items-center gap-3">
              <Shield className="w-5 h-5 text-sky-400" />
              <div>
                <div className="font-bold text-sm">Bot Zorluk Seviyesi</div>
                <div className="text-xs text-white/60">
                  Yapay zeka isabet ve savunma hızı
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {DIFFICULTY_NAMES.map((label, idx) => (
                <button
                  key={label}
                  onClick={() => {
                    playSelect();
                    applyChange({ difficulty: idx });
                  }}
                  className={`py-2 rounded-xl font-bold text-xs transition border ${
                    localSettings.difficulty === idx
                      ? 'bg-amber-400 text-black border-amber-300 shadow-lg shadow-amber-400/20'
                      : 'bg-white/5 text-white/70 border-white/10 hover:bg-white/10'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          onClick={() => {
            playSelect();
            onClose();
          }}
          className="mt-5 w-full py-3 rounded-2xl bg-gradient-to-r from-amber-400 to-amber-500 text-black font-black tracking-wider uppercase text-sm hover:brightness-110 transition shadow-lg shadow-amber-500/20"
        >
          Tamam
        </button>
      </div>
    </div>
  );
};
