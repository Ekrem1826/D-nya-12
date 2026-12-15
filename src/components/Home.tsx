import React, { useState } from 'react';
import {
  ArrowRight, Award, Check, ChevronRight, CircleHelp, Clock3, Maximize2, Minimize2,
  Settings2, Shield, Sparkles, Target, Trophy, Users, X, Zap,
} from 'lucide-react';
import { DIFFICULTY_NAMES, TEAMS_DATA } from '../game/constants';
import {
  GameSettings, loadSettings, MATCH_DURATION_MINUTES_OPTIONS, saveSettings,
} from '../game/settings';
import { CupArt } from './CupArt';
import './home.css';

export type HomePanel = 'settings' | 'help' | null;
type Props = {
  hasSave: boolean;
  panel: HomePanel;
  setPanel: (value: HomePanel) => void;
  preferences: Pick<GameSettings, 'matchDurationMinutes' | 'difficulty' | 'passEnabled' | 'aimGuideEnabled'>;
  onSettings: (patch: Partial<GameSettings>) => void;
  onTournament: () => void;
  onContinue: () => void;
  onQuick: (mode: 'quick' | 'twoPlayer') => void;
  onTraining: () => void;
  onCareer: () => void;
  fullscreen: boolean;
  toggleFullscreen: () => void;
};

function Options<T extends string | number>({label, value, options, change}: {
  label: string; value: T; options: readonly (readonly [T, string])[]; change: (next: T) => void;
}) {
  return <fieldset className="ff-options">
    <legend>{label}</legend>
    <div>{options.map(([key, text]) =>
      <button key={key} aria-pressed={value === key} onClick={() => change(key)}>
        {value === key && <Check size={13} strokeWidth={3}/>}{text}
      </button>)}</div>
  </fieldset>;
}

function readRecord() {
  try {
    return Math.max(0, Number(localStorage.getItem('fiske_futbol_freekick_highscore_v1')) || 0);
  } catch { return 0; }
}

export function Home(props: Props) {
  const {panel, setPanel, hasSave, preferences} = props;
  const [local, setLocal] = useState(loadSettings);
  const [record] = useState(readRecord);
  const settings = {...local, ...preferences};
  const update = (patch: Partial<GameSettings>) => {
    setLocal(saveSettings(patch));
    props.onSettings(patch);
  };
  const close = () => setPanel(null);
  const modes = [
    {icon: Zap, heading: 'Hızlı maç', note: 'Bota karşı', action: () => props.onQuick('quick')},
    {icon: Users, heading: 'İki kişilik', note: 'Aynı cihazda', action: () => props.onQuick('twoPlayer')},
    {icon: Target, heading: 'Frikik', note: record ? 'Rekor · ' + record : '10 atış', action: props.onTraining},
  ];
  return <main className="ff-home safe-area-container scrollable-view" data-time={settings.stadiumTime}>
    <div className="ff-shell">
      <header className="ff-nav">
        <div><Shield size={25} fill="#ffcc56" strokeWidth={2.6}/> DÜNYA KUPASI</div>
        <button aria-label="Nasıl oynanır?" onClick={() => setPanel('help')}><CircleHelp size={21}/></button>
        <button aria-label="Ayarlar" onClick={() => setPanel('settings')}><Settings2 size={22}/></button>
      </header>
      <section className="ff-hero">
        <div className="ff-stands" aria-hidden="true"/>
        <div className="ff-field" aria-hidden="true"/>
        <div className="ff-copy">
          <div className="ff-eyebrow"><i/> {TEAMS_DATA.length} MİLLÎ TAKIM</div>
          <h1>FİSKE<br/><em>FUTBOL</em></h1>
        </div>
        <CupArt/>
      </section>
      <section className="ff-play">
        <button className="ff-main" onClick={hasSave ? props.onContinue : props.onTournament}>
          <Trophy size={26} strokeWidth={2.3}/>
          <span>{hasSave ? 'Turnuvaya devam et' : 'Turnuvaya başla'}</span>
          <ArrowRight size={23}/>
        </button>
        {hasSave && <button className="ff-new" onClick={props.onTournament}>Yeni turnuva başlat <ChevronRight size={16}/></button>}
        <div className="ff-modes">
          {modes.map(({icon: Icon, heading, note, action}) =>
            <button key={heading} onClick={action}>
              <Icon size={26} strokeWidth={2.15}/><strong>{heading}</strong><small>{note}</small>
            </button>
          )}
        </div>
        <button className="ff-career" onClick={props.onCareer}>
          <Award size={23}/><span>Kariyer ve başarımlar</span><ChevronRight size={19}/>
        </button>
        <button className="ff-meta" onClick={() => setPanel('settings')}>
          <Clock3 size={15}/> {settings.matchDurationMinutes} dk <i/> {DIFFICULTY_NAMES[settings.difficulty]} <i/>
          {{day:'Gündüz', dusk:'Gün batımı', night:'Gece'}[settings.stadiumTime]} <Settings2 size={15}/>
        </button>
      </section>
    </div>
    {panel && <div className="ff-shade" onClick={e => {if (e.target === e.currentTarget) close();}}>
      <section className="ff-sheet scrollable-view" role="dialog" aria-modal="true" aria-labelledby="ff-panel-title">
        <header>
          <h2 id="ff-panel-title">{panel === 'help' ? 'Nasıl oynanır?' : 'Ayarlar'}</h2>
          <button aria-label="Kapat" onClick={close} autoFocus><X size={21}/></button>
        </header>
        {panel === 'settings' ? <>
          <p>Turnuva zorluğu ve süresi yalnızca turnuva kurulurken seçilir.</p>
          <Options label="Hızlı maç zorluğu" value={settings.difficulty}
            options={DIFFICULTY_NAMES.map((n,i) => [i,n] as const)} change={difficulty => update({difficulty})}/>
          <Options label="Hızlı maç süresi" value={settings.matchDurationMinutes}
            options={MATCH_DURATION_MINUTES_OPTIONS.map(n => [n, n + ' dk'] as const)}
            change={matchDurationMinutes => update({matchDurationMinutes})}/>
          <Options label="Stadyum ışığı" value={settings.stadiumTime}
            options={[[ 'day','Gündüz'],['dusk','Akşam'],['night','Gece']] as const}
            change={stadiumTime => update({stadiumTime})}/>
          <Options label="Grafik kalitesi" value={settings.graphicsQuality}
            options={[[ 'low','Düşük'],['medium','Orta'],['high','Yüksek']] as const}
            change={graphicsQuality => update({graphicsQuality})}/>
          <p>Düşük kalite gölgeleri azaltır ve pil tüketimini düşürmeye yardımcı olur.</p>
          {([['passEnabled','İsabetli pasta ek hamle'],['aimGuideEnabled','Nişan çizgisi'],
             ['soundEnabled','Ses efektleri'],['musicEnabled','Tribün sesi'],
             ['vibrationEnabled','Titreşim']] as const).map(([key,label]) =>
            <button key={key} className="ff-switch" role="switch" aria-checked={settings[key]}
              onClick={() => update({[key]: !settings[key]})}>
              {label} <b>{settings[key] ? 'Açık' : 'Kapalı'}</b>
            </button>)}
          {document.fullscreenEnabled && <button className="ff-switch" onClick={props.toggleFullscreen}>
            {props.fullscreen ? 'Tam ekrandan çık' : 'Tam ekrana geç'}
            {props.fullscreen ? <Minimize2 size={19}/> : <Maximize2 size={19}/>}
          </button>}
        </> : <>
          <h3>1 · Oyuncunu seç</h3>
          <p>Sahadaki oyuncuya veya alt sıradaki forma numarasına dokun. Beyaz ok seçtiğin oyuncuyu gösterir.</p>
          <h3>2 · Çek ve bırak</h3>
          <p>Vurmak istediğin yönün tersine sürükle. Daha fazla çekersen vuruş güçlenir. Vazgeçmek için parmağını başlangıç noktasına geri getir.</p>
          <h3>3 · Pasla devam et</h3>
          <p>Paslı oyunda isabetli pas ek hamle kazandırır. Pası alan oyuncuyla her yöne şut çekebilirsin.</p>
          <h3>4 · Kamerayı ayarla</h3>
          <p>İki parmakla yakınlaştır. Tüm sahayı görmek için üstteki kamera düğmesinden Taktik veya Kuşbakışı görünümünü seç.</p>
          <h3><Sparkles size={16}/> Özel yetenekler</h3>
          <p>Süper şut ve falsolu pası maçta birer kez kullanabilirsin.</p>
        </>}
        <button className="ff-main" onClick={close}>{panel === 'help' ? 'Anladım' : 'Tamam'}</button>
      </section>
    </div>}
  </main>;
}
