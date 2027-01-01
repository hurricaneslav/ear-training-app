import { useState, useEffect } from 'react';
import { getMicDevice, setMicDevice, listMics } from '../audio/mic.js';

export default function MicSetup({ mic, onChange }) {
  const [mics, setMics] = useState([]);
  const [value, setValue] = useState(getMicDevice());
  const [info, setInfo] = useState('');
  useEffect(() => {
    const tick = () => { listMics().then(setMics); setInfo(mic.info()); };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [mic]);
  const pick = (v) => { setValue(v); setMicDevice(v); mic.closeStream(); if (onChange) onChange(); };
  return (
    <details className="muted" style={{ margin: '8px 0', fontSize: 12 }}>
      <summary>Микрофон и наушники</summary>
      <select value={value} onChange={(e) => pick(e.target.value)} style={{ width: '100%', margin: '6px 0' }}>
        <option value="">авто (с Bluetooth — микрофон телефона)</option>
        {mics.filter((d) => d.deviceId).map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `микрофон ${i + 1}`}</option>)}
      </select>
      <div>{info}</div>
    </details>
  );
}
