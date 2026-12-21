import { midiName } from '../audio/pitch.js';
import { INSTRUMENTS } from '../audio/instruments.js';

export const TONIC_MIN = 28; // E1 (для своих мелодий шире, чем у встроенных уровней)
export const TONIC_MAX = 76; // E5
const TONICS = Array.from({ length: TONIC_MAX - TONIC_MIN + 1 }, (_, i) => TONIC_MIN + i);

function Pills({ value, options, onChange }) {
  return (
    <div className="row" style={{ flexWrap: 'wrap' }}>
      {options.map(([v, label]) => (
        <button key={String(v)} className={`pill ${value === v ? 'on' : ''}`} style={{ textAlign: 'center' }} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

function NoteSelect({ value, onChange }) {
  return (
    <select className="vocal-select" value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {TONICS.map((m) => <option key={m} value={m}>{midiName(m)}{m === 60 ? ' (средняя до)' : ''}</option>)}
    </select>
  );
}

function Slider({ label, value, min, max, step, onChange, suffix = '' }) {
  return (
    <label className="vocal-slider">
      <span>{label}: <b>{value}{suffix}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

// Звук опорных нот: инструмент, громкость, темп. Меняется прямо во время упражнения.
export function SoundControls({ cfg, onCfg, level, showTempo = true, showDrone = false }) {
  const bpm = level ? Math.round(level.bpm * cfg.tempo / 100) : null;
  return (
    <div>
      <Pills
        value={cfg.instrument}
        onChange={(v) => onCfg({ instrument: v })}
        options={Object.values(INSTRUMENTS).map((i) => [i.id, i.name])}
      />
      <div className="vocal-sliders">
        <Slider label="Громкость" value={cfg.volume} min={0} max={150} step={5} suffix="%" onChange={(v) => onCfg({ volume: v })} />
        <Slider label="Эталон (фраза, подсказки, аккомпанемент)" value={cfg.refVolume} min={0} max={150} step={5} suffix="%" onChange={(v) => onCfg({ refVolume: v })} />
        {showDrone && (
          <Slider label="Бурдон (повторяющийся бас тоники)" value={cfg.droneVolume} min={0} max={150} step={5} suffix="%" onChange={(v) => onCfg({ droneVolume: v })} />
        )}
        {showTempo && (
          <Slider
            label={bpm ? `Темп · ${bpm} BPM` : 'Темп'}
            value={cfg.tempo} min={50} max={150} step={5} suffix="%"
            onChange={(v) => onCfg({ tempo: v })}
          />
        )}
      </div>
    </div>
  );
}

// Чувствительность микрофона — подстраивается на лету
export function SensControl({ cfg, onCfg }) {
  return (
    <div>
      <Pills
        value={cfg.sens}
        onChange={(v) => onCfg({ sens: v })}
        options={[['normal', 'Обычная'], ['high', 'Высокая'], ['max', 'Максимальная']]}
      />
      <p className="muted" style={{ marginTop: 6 }}>
        Чувствительность микрофона. Выше — слышит тише и дальше, но может ловить шум; ориентир — белая метка у полоски уровня на экране.
      </p>
    </div>
  );
}

export function AgcControl({ cfg, onCfg }) {
  return (
    <div>
      <Pills
        value={cfg.agc}
        onChange={(v) => onCfg({ agc: v })}
        options={[[true, 'Автоусиление вкл'], [false, 'Автоусиление выкл']]}
      />
      <p className="muted" style={{ marginTop: 6 }}>Автоусиление браузера поднимает тихий голос. При смене микрофон переоткроется.</p>
    </div>
  );
}

// Микрофон целиком (для свободного режима)
export function MicSettings({ cfg, onCfg }) {
  return (
    <>
      <div className="section-title">Микрофон</div>
      <SensControl cfg={cfg} onCfg={onCfg} />
      <div style={{ marginTop: 8 }}><AgcControl cfg={cfg} onCfg={onCfg} /></div>
    </>
  );
}

// inSession — внутри упражнения: тоника, звук и чувствительность уже вынесены на экран, здесь остальное
export default function VocalSettings({ cfg, onCfg, inSession = false }) {
  const shift = (d) => onCfg({ tonic: Math.max(TONIC_MIN, Math.min(TONIC_MAX, cfg.tonic + d)) });
  return (
    <div>
      {!inSession && (
        <>
          <div className="section-title">Тоника (стартовая нота)</div>
          <div className="row">
            <button className="pill" style={{ textAlign: 'center' }} onClick={() => shift(-1)}>− полутон</button>
            <NoteSelect value={cfg.tonic} onChange={(v) => onCfg({ tonic: v })} />
            <button className="pill" style={{ textAlign: 'center' }} onClick={() => shift(1)}>+ полутон</button>
          </div>
          <div className="section-title">Звук опорных нот</div>
          <SoundControls cfg={cfg} onCfg={onCfg} />
        </>
      )}

      <div className="section-title">Режим теста</div>
      <Pills
        value={cfg.testMode}
        onChange={(v) => onCfg({ testMode: v })}
        options={[['along', 'Подпевать'], ['listenFirst', 'Фраза → повтор'], ['memory', 'По памяти']]}
      />
      <p className="muted" style={{ marginTop: 6 }}>
        {cfg.testMode === 'along' && 'Мелодия играет, ты подпеваешь (лучше в наушниках). Самый лёгкий режим.'}
        {cfg.testMode === 'listenFirst' && 'Сначала вся фраза звучит целиком, потом ты повторяешь её сам — блоки остаются на экране, но звучит только тоника. Средний уровень сложности.'}
        {cfg.testMode === 'memory' && 'Играет только тоника, мелодию поёшь сам по блокам. Самый сложный режим.'}
      </p>

      <div className="section-title">Подписи на блоках</div>
      <Pills
        value={cfg.showDegrees}
        onChange={(v) => onCfg({ showDegrees: v })}
        options={[[true, 'Ступени включены'], [false, 'Выключены']]}
      />
      <p className="muted" style={{ marginTop: 6 }}>
        1 — тоника, 3 — терция, 5 — квинта, ♭3 — малая терция; апостроф — октавой выше (1' — октава), запятая — октавой ниже.
      </p>

      <div className="section-title">Октава</div>
      <Pills
        value={cfg.octave}
        onChange={(v) => onCfg({ octave: v })}
        options={[['any', 'Любая — в своём регистре'], ['exact', 'Точно — октава важна']]}
      />
      <p className="muted" style={{ marginTop: 6 }}>
        «Точно»: нота должна прозвучать в той же октаве, что и на экране — так можно оценить свой диапазон (например, C2–C5).
      </p>

      <div className="section-title">Непрерывный режим</div>
      <Pills
        value={cfg.continuous}
        onChange={(v) => onCfg({ continuous: v })}
        options={[[false, 'Один раунд'], [true, 'Непрерывно']]}
      />
      {cfg.continuous && (
        <>
          <p className="muted" style={{ margin: '8px 0 6px' }}>Раунд за раундом без перезапуска. Тональность между раундами:</p>
          <Pills
            value={cfg.autoKey}
            onChange={(v) => onCfg({ autoKey: v })}
            options={[['fixed', 'Не менять'], ['up', '↑ Вверх'], ['down', '↓ Вниз'], ['bounce', '↕ Качели']]}
          />
          {cfg.autoKey !== 'fixed' && (
            <>
              <div style={{ marginTop: 8 }}>
                <Pills value={cfg.autoStep} onChange={(v) => onCfg({ autoStep: v })} options={[[1, 'Шаг: полутон'], [2, 'Шаг: тон']]} />
              </div>
              <p className="muted" style={{ margin: '8px 0 6px' }}>Менять тонику в границах (от и до):</p>
              <div className="row">
                <NoteSelect value={cfg.keyLo} onChange={(v) => onCfg({ keyLo: v, keyHi: Math.max(cfg.keyHi, v) })} />
                <NoteSelect value={cfg.keyHi} onChange={(v) => onCfg({ keyHi: v, keyLo: Math.min(cfg.keyLo, v) })} />
              </div>
            </>
          )}
        </>
      )}

      <div className="section-title">Микрофон</div>
      {!inSession && <SensControl cfg={cfg} onCfg={onCfg} />}
      <div style={{ marginTop: inSession ? 0 : 8 }}><AgcControl cfg={cfg} onCfg={onCfg} /></div>
    </div>
  );
}
