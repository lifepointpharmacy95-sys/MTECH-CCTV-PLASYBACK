import { useState } from 'react';
import type { Camera } from '@/lib/roster';
import { ZoomIn, ZoomOut } from 'lucide-react';

export function PtzPanel({ camera, onClose }: { camera?: Camera; onClose: () => void }) {
  const [zoom, setZoom] = useState(1);
  const [message, setMessage] = useState('');
  const [preset, setPreset] = useState('01 · Dispensary Main Counter');
  const command = (text: string) => setMessage(`${text} · Camera PTZ endpoint is not configured`);
  return <aside className="ptz-panel">
    <div className="panel-heading"><strong>PTZ Controller</strong><button className="icon-button" aria-label="Collapse PTZ panel" onClick={onClose}>›</button></div>
    <div className="ptz-camera">{camera?.name || 'Select a camera'}<small>Pan / Tilt / Zoom</small></div>
    <div className="ptz-pad" aria-label="Pan tilt controls">
      {['↖','↑','↗','←','•','→','↙','↓','↘'].map((direction,index)=><button key={direction} className={index===4?'ptz-center':''} aria-label={`Pan tilt ${direction}`} onClick={()=>command(`Pan / tilt ${direction}`)}>{direction}</button>)}
    </div>
    <div className="zoom-controls"><span>OPTICAL ZOOM · {zoom}×</span><div><button onClick={()=>{setZoom(Math.max(1,zoom-.5));command('Zoom out');}}><ZoomOut size={13}/> Zoom</button><button onClick={()=>{setZoom(Math.min(8,zoom+.5));command('Zoom in');}}><ZoomIn size={13}/> Zoom</button></div></div>
    <label className="preset-select">PRESET SELECTION<select value={preset} onChange={e=>setPreset(e.target.value)}><option>01 · Dispensary Main Counter</option><option>02 · Narcotics Vault Door</option><option>03 · Cash Register 01</option></select></label>
    <div className="preset-buttons"><button onClick={()=>command(`Call ${preset}`)}>Call Preset</button><button onClick={()=>command(`Save ${preset}`)}>Set Preset</button></div>
    <p className="ptz-hint">{message || 'Control pad responds locally; hardware control requires a configured camera PTZ endpoint.'}</p>
  </aside>;
}
