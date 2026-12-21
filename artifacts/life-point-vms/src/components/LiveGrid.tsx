import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera as CameraIcon, Expand, Maximize2, Pause, Play, Radio, Volume2, VolumeX } from 'lucide-react';
import type { Branch, Camera } from '@/lib/roster';
import CameraStream from '@/components/CameraStream';
import { PtzPanel } from '@/components/PtzPanel';

type Props = { cameras: Camera[]; branches: Branch[]; onSelect: (camera: Camera) => void; selectedId?: string; loading?: boolean };
export function LiveGrid({ cameras, branches, onSelect, selectedId, loading = false }: Props) {
  const [layout, setLayout] = useState('4x5');
  const [treeOpen, setTreeOpen] = useState(true);
  const [ptzOpen, setPtzOpen] = useState(true);
  const [search, setSearch] = useState('');
  const [tour, setTour] = useState(false);
  const restoreLayout = useRef(layout);
  const [streaming, setStreaming] = useState(true);
  const [unmutedCameraIds, setUnmutedCameraIds] = useState<Set<string>>(() => new Set());
  const [full, setFull] = useState(false);
  const [fullscreenTile, setFullscreenTile] = useState<string | null>(null);
  const [fullscreenError, setFullscreenError] = useState('');
  const [qualityOverrides, setQualityOverrides] = useState<Record<string, boolean>>({});
  const liveCenterRef = useRef<HTMLElement | null>(null);
  const [streamStates, setStreamStates] = useState<Record<string, string>>({});
  const visible = useMemo(() => cameras.filter(c => `${c.code} ${c.name} ${branches.find(b => b.id === c.branch_id)?.code}`.toLowerCase().includes(search.toLowerCase())), [cameras, branches, search]);
  const gridColumns = Number(layout[0]);
  const gridRows = layout === '4x5' ? 5 : gridColumns;
  const visibleSlots = gridColumns * gridRows;
  const tourCamera = visible.find(camera => camera.id === selectedId) ?? visible[0];
  const shown = tour
    ? tourCamera ? [tourCamera] : []
    : visible.slice(0, visibleSlots);
  const liveCount = streaming
    ? cameras.filter(camera => streamStates[camera.id] === 'live').length
    : 0;
  const setStreamState = useCallback((cameraId: string, status: string) => {
    setStreamStates(current => current[cameraId] === status
      ? current
      : { ...current, [cameraId]: status });
  }, []);
  const changeLayout = (value: string) => {
    setQualityOverrides({});
    setLayout(value);
  };
  useEffect(() => {
    if (!tour || cameras.length < 2) return;
    const timer = setInterval(() => onSelect(cameras[(cameras.findIndex(c => c.id === selectedId) + 1) % cameras.length]), 8000);
    return () => clearInterval(timer);
  }, [tour, cameras, onSelect, selectedId]);
  useEffect(() => {
    const syncFullscreenState = () => {
      const activeElement = document.fullscreenElement;
      setFull(activeElement === liveCenterRef.current);
      const nextFullscreenTile =
        activeElement instanceof HTMLElement && activeElement.id.startsWith('tile-')
          ? activeElement.id.slice('tile-'.length)
          : null;
      setFullscreenTile(nextFullscreenTile);
      setQualityOverrides({});
    };
    document.addEventListener('fullscreenchange', syncFullscreenState);
    return () => document.removeEventListener('fullscreenchange', syncFullscreenState);
  }, []);
  const fullscreen = async (id?: string) => {
    const target = id ? document.getElementById(`tile-${id}`) : liveCenterRef.current;
    if (!target || typeof target.requestFullscreen !== 'function') {
      setFullscreenError('Fullscreen is not supported in this browser.');
      return;
    }
    setFullscreenError('');
    try {
      if (document.fullscreenElement === target) {
        await document.exitFullscreen();
        return;
      }
      if (document.fullscreenElement) await document.exitFullscreen();
      await target.requestFullscreen();
    } catch (error) {
      setFullscreenError(error instanceof Error ? error.message : 'Unable to enter fullscreen.');
    }
  };
  return <div className="workspace">
    {treeOpen ? <aside className="tree-panel">
      <div className="panel-heading"><strong>Branch &amp; Device Tree</strong><button className="icon-button" aria-label="Collapse Branch Tree" onClick={() => setTreeOpen(false)}>‹</button></div>
      <div className="tree-search"><input value={search} onChange={e => setSearch(e.target.value)} placeholder={`Filter ${branches.length} branches, ${cameras.length} cams...`} aria-label="Filter branches and cameras"/></div>
      <div className="tree-list">
        {branches.map((branch, branchIndex) => {
          const branchCams = visible.filter(camera => camera.branch_id === branch.id);
          return <details key={branch.id} open={search.length > 0 || branchIndex < 3} className="branch-tree">
            <summary><span className="folder-mark">▣</span><span className="branch-label">{branch.code} · {branch.name}</span><span className="count-mono">{branchCams.filter(c => streamStates[c.id] === 'live').length}/{branchCams.length}</span></summary>
            <ul>{branchCams.map(camera => <li key={camera.id} className={selectedId === camera.id ? 'selected' : ''} onClick={() => onSelect(camera)}>
              <span className={`status-dot ${streamStates[camera.id] === 'live' ? 'online-dot' : streamStates[camera.id] === 'connecting' ? 'connecting-dot' : 'offline-dot'}`}/><span>{camera.name}</span><em>{camera.online ? camera.resolution : 'OFF'}</em>
            </li>)}</ul>
          </details>;
        })}
        {!branches.length && <div className="empty-note">No branches found. Add a branch from Devices.</div>}
      </div>
    </aside> : <button className="tree-reopen" aria-label="Expand Branch Tree" onClick={() => setTreeOpen(true)}>›</button>}

    <main className="live-center" ref={liveCenterRef}>
      {fullscreenError&&<div className="notice-line" role="status">{fullscreenError}<button type="button" onClick={()=>setFullscreenError('')}>Dismiss</button></div>}
      <div className="grid-well" style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0,1fr))`, gridTemplateRows: `repeat(${gridRows}, minmax(130px,1fr))` }}>
        {loading && !cameras.length && Array.from({length: visibleSlots},(_,i)=><div className="camera-skeleton" key={i}><span/><div/><small>LOADING INVENTORY</small></div>)}
        {shown.map((camera, index) => {
          const branch = branches.find(b => b.id === camera.branch_id);
          const streamState = streamStates[camera.id]
            ?? (!camera.online ? 'disabled' : camera.stream_key && branch?.tailscale_domain ? 'connecting' : 'configuration');
          const isLive = streaming && streamState === 'live';
          const autoHd = layout === '1x1' || fullscreenTile === camera.id;
          const useHd = qualityOverrides[camera.id] ?? autoHd;
          const tileMuted = !unmutedCameraIds.has(camera.id);
          const activeHd = useHd && tileMuted;
          const streamSource = camera.stream_key
            ? activeHd ? `${camera.stream_key}-HD` : camera.stream_key
            : undefined;
          const tileLabel = !camera.online
            ? 'DISABLED'
            : isLive
              ? 'LIVE'
              : streamState === 'connecting'
                ? 'CONNECTING'
                : streamState === 'offline'
                  ? 'OFFLINE'
                  : 'CONFIG REQUIRED';
          return <article key={camera.id} id={`tile-${camera.id}`} className={`camera-tile ${camera.id === (fullscreenTile || selectedId) ? 'tile-selected' : ''}`} onClick={() => onSelect(camera)}>
            <header className="tile-top"><span className={`status-dot ${isLive ? 'online-dot' : streamState === 'connecting' ? 'connecting-dot' : 'offline-dot'}`}/><strong>{branch?.code} · {camera.name}</strong><span className="tile-channel">CH{String(index + 1).padStart(2,'0')}</span></header>
            <div className="tile-video">{streaming ? <CameraStream camera={camera} host={branch?.tailscale_domain} source={camera.online ? streamSource : undefined} fallbackSource={activeHd ? camera.stream_key ?? undefined : undefined} muted={tileMuted} onStatus={status => setStreamState(camera.id, status)}/> : <div className="stream-state"><Pause size={22}/><strong>STREAM PAUSED</strong><span>Start All to resume live video</span></div>}
              <div className="tile-hover-actions">
                <button title="Select camera" onClick={e => { e.stopPropagation(); onSelect(camera); }}><CameraIcon size={15}/></button>
                <button title={tileMuted ? 'Unmute' : 'Mute'} aria-label={`${tileMuted ? 'Unmute' : 'Mute'} ${camera.name}`} aria-pressed={!tileMuted} onClick={e => { e.stopPropagation(); setUnmutedCameraIds(current => { const next = new Set(current); if (next.has(camera.id)) next.delete(camera.id); else next.add(camera.id); return next; }); }}>{tileMuted ? <VolumeX size={15}/> : <Volume2 size={15}/>}</button>
                <button title="Fullscreen camera" onClick={e => { e.stopPropagation(); void fullscreen(camera.id); }}><Maximize2 size={15}/></button>
                <button title="Expand camera" onClick={e => { e.stopPropagation(); changeLayout('1x1'); onSelect(camera); }}><Expand size={15}/></button>
              </div>
            </div>
            <footer className="tile-bottom"><span>{camera.code}</span><button className={`quality-toggle ${activeHd ? 'quality-hd' : ''}`} type="button" title={tileMuted ? `Switch to ${activeHd ? 'SD' : 'HD'} stream` : 'Audio mode uses the SD sub-stream'} aria-label={tileMuted ? `Switch ${camera.name} to ${activeHd ? 'SD' : 'HD'} stream` : `${camera.name} is using the SD sub-stream for audio`} aria-pressed={activeHd} disabled={!tileMuted} onClick={event => { event.stopPropagation(); setQualityOverrides(current => ({ ...current, [camera.id]: !(current[camera.id] ?? autoHd) })); }}>{activeHd ? 'HD' : 'SD'}</button><span>{tileLabel}</span></footer>
          </article>;
        })}
        {!loading && shown.length === 0 && <div className="grid-empty">{cameras.length ? 'No cameras match this filter.' : 'No cameras in inventory. Add cameras from Devices.'}</div>}
      </div>
      <footer className="live-toolbar">
        <div className="layout-controls"><span className="toolbar-label">LAYOUT</span>{['1x1','2x2','3x3','4x4','4x5'].map(value => <button key={value} className={`control-button ${layout === value ? 'is-active' : ''}`} onClick={() => { if (tour) setTour(false); changeLayout(value); }}>{value}</button>)}</div>
        <div className="toolbar-actions">
          <button className={`control-button ${tour ? 'is-active' : ''}`} onClick={() => {
            if (tour) {
              setTour(false);
              changeLayout(restoreLayout.current);
            } else {
              restoreLayout.current = layout;
              if (!selectedId && cameras[0]) onSelect(cameras[0]);
              changeLayout('1x1');
              setTour(true);
            }
          }}><Radio size={14}/>{tour ? 'Stop Tour' : 'Auto-Sequence Tour'}</button>
          <button className={`control-button ${full ? 'is-active' : ''}`} type="button" aria-pressed={full} onClick={() => { void fullscreen(); }}><Maximize2 size={14}/>{full ? 'Exit Fullscreen' : 'TV Fullscreen'}</button>
          <button className={`control-button ${streaming ? 'danger-outline' : 'is-active'}`} onClick={() => setStreaming(!streaming)}>{streaming ? <Pause size={14}/> : <Play size={14}/>} {streaming ? 'Stop All' : 'Start All'}</button>
        </div>
         <div className="toolbar-status"><span className={`status-dot ${liveCount ? 'online-dot' : 'offline-dot'}`}/>{liveCount} / {cameras.length} LIVE</div>
      </footer>
    </main>
    {ptzOpen ? <PtzPanel camera={cameras.find(c => c.id === selectedId)} onClose={() => setPtzOpen(false)}/> : <button className="ptz-reopen" onClick={() => setPtzOpen(true)} aria-label="Expand PTZ panel">‹ PTZ</button>}
  </div>;
}
