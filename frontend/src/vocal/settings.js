// Настройки раздела «Вокал»: значения по умолчанию, хранение и автосдвиг тональности.
export const DEFAULT_CFG = {
  tonic: 48,            // MIDI тоники (C3)
  singAlong: true,      // играть мелодию во время теста (в наушниках)
  octave: 'any',        // 'any' — октава не важна, 'exact' — нота должна быть в той же октаве
  continuous: false,    // непрерывный режим: раунд за раундом без перезапуска
  autoKey: 'fixed',     // 'fixed' | 'up' | 'down' | 'bounce' — как меняется тоника между раундами
  autoStep: 1,          // шаг смены тоники, полутонов
  keyLo: 40,            // границы автосдвига тоники
  keyHi: 55,
  sens: 'high',         // чувствительность микрофона: 'normal' | 'high' | 'max'
  agc: true,            // автоусиление микрофона браузером
  instrument: 'piano',  // звук опорных нот: 'piano' | 'bass' | 'guitar'
  volume: 100,          // громкость опорных нот, %
  tempo: 100,           // темп, % от штатного темпа уровня
};

// громкость в % → множитель (квадратичная кривая: на слух ползунок ведёт себя ровнее)
export const volToGain = (pct) => Math.pow(Math.max(0, pct) / 100, 2);

const KEY = 'vocal_cfg';

export function loadCfg() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_CFG, ...JSON.parse(raw) };
    // миграция со старых ключей версии 0.2
    const t = localStorage.getItem('vocal_tonic');
    const s = localStorage.getItem('vocal_sing_along');
    return {
      ...DEFAULT_CFG,
      ...(t != null ? { tonic: JSON.parse(t) } : {}),
      ...(s != null ? { singAlong: JSON.parse(s) } : {}),
    };
  } catch (e) {
    return { ...DEFAULT_CFG };
  }
}

export function saveCfg(cfg) {
  try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* хранилище недоступно */ }
}

// Следующая тоника в непрерывном режиме. null — достигнут край диапазона (серия заканчивается).
export function nextTonic(tonic, cfg, dir = 1) {
  const step = cfg.autoStep;
  if (cfg.autoKey === 'fixed') return { tonic, dir };
  if (cfg.autoKey === 'up') {
    const n = tonic + step;
    return n > cfg.keyHi ? null : { tonic: n, dir: 1 };
  }
  if (cfg.autoKey === 'down') {
    const n = tonic - step;
    return n < cfg.keyLo ? null : { tonic: n, dir: -1 };
  }
  // «качели»: вверх до границы, потом вниз, и так по кругу
  let d = dir;
  let n = tonic + d * step;
  if (n > cfg.keyHi || n < cfg.keyLo) {
    d = -d;
    n = tonic + d * step;
    if (n > cfg.keyHi || n < cfg.keyLo) return { tonic, dir: d };
  }
  return { tonic: n, dir: d };
}
