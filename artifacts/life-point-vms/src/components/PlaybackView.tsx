import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, MouseEvent } from 'react';
import { AlertCircle, CalendarDays, ChevronLeft, ChevronRight, Download, FastForward, KeyRound, LockKeyhole, Pause, Play, RefreshCw, Scissors, ShieldCheck, SkipBack, SkipForward, Volume2, X } from 'lucide-react';
import type { Branch, Camera } from '@/lib/roster';
import CameraStream from '@/components/CameraStream';
import { RecordedVideo } from '@/components/RecordedVideo';
import {
  createHikvisionPlaybackStream,
  fetchRecordingIndex,
  removeHikvisionPlaybackStream,
  requestClipExport,
  startBrowserDownload,
  type BranchCredentials,
  type RecordingIndex,
  type RecordingSegment,
} from '@/lib/recordings';

export function PlaybackView({ cameras, branches }: { cameras: Camera[]; branches: Branch[] }) {
  const [layout, setLayout] = useState<1 | 2>(2);
  const [selected, setSelected] = useState<string[]>([]);
  const [clipCameraId, setClipCameraId] = useState('');
  const [day, setDay] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  const [calendarMonth, setCalendarMonth] = useState(() => day.slice(0, 7));
  const [timelineZoom, setTimelineZoom] = useState<24 | 6 | 1>(24);
  const [cursorSeconds, setCursorSeconds] = useState(14 * 3600 + 32 * 60);
  const [seekRevision, setSeekRevision] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [sync, setSync] = useState(true);
  const [sidebar, setSidebar] = useState(true);
  const [notice, setNotice] = useState('');
  const [cut, setCut] = useState(false);
  const [cutRange, setCutRange] = useState<{ start: number; end: number | null } | null>(null);
  const [indexes, setIndexes] = useState<Record<string, { loading: boolean; error: string; data?: RecordingIndex }>>({});
  const [branchCredentials, setBranchCredentials] = useState<Record<string, BranchCredentials>>({});
  const [accessBranchId, setAccessBranchId] = useState<string | null>(null);
  const [accessUsername, setAccessUsername] = useState('');
  const [accessPassword, setAccessPassword] = useState('');
  const [accessError, setAccessError] = useState('');
  const [sdCamera, setSdCamera] = useState<Camera | null>(null);
  const [sdError, setSdError] = useState('');
  const [sdBusy, setSdBusy] = useState(false);
  const [sdStream, setSdStream] = useState<{ cameraId: string; streamName: string; branchId: string; host: string; day: string; seekRevision: number; startMs: number } | null>(null);
  const [exporting, setExporting] = useState(false);
  const lastClockUpdate = useRef(0);
  const sdStreamRef = useRef(sdStream);
  const branchesRef = useRef(branches);
  sdStreamRef.current = sdStream;
  branchesRef.current = branches;
  const dayStartMs = useMemo(() => new Date(`${day}T00:00:00`).getTime(), [day]);
  const cursorMs = dayStartMs + cursorSeconds * 1000;
  const timelineDurationSeconds = timelineZoom * 3600;
  const timelineTickSeconds = timelineZoom === 24 ? 3600 : timelineZoom === 6 ? 1800 : 300;
  const rawTimelineStart = timelineZoom === 24 ? 0 : Math.max(0, Math.min(86400 - timelineDurationSeconds, cursorSeconds - timelineDurationSeconds / 2));
  const timelineStartSeconds = timelineZoom === 24 ? 0 : Math.floor(rawTimelineStart / timelineTickSeconds) * timelineTickSeconds;
  const timelineTicks = useMemo(
    () => Array.from({ length: Math.floor(timelineDurationSeconds / timelineTickSeconds) + 1 }, (_, index) => timelineStartSeconds + index * timelineTickSeconds),
    [timelineDurationSeconds, timelineTickSeconds, timelineStartSeconds],
  );
  const calendarDates = useMemo(() => {
    const first = new Date(`${calendarMonth}-01T00:00:00`);
    const gridStart = new Date(first);
    gridStart.setDate(1 - first.getDay());
    const totalDays = Math.ceil((first.getDay() + new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()) / 7) * 7;
    return Array.from({ length: totalDays }, (_, index) => {
      const date = new Date(gridStart);
      date.setDate(gridStart.getDate() + index);
      return {
        key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
        label: date.getDate(),
        inMonth: date.getMonth() === first.getMonth(),
      };
    });
  }, [calendarMonth]);
  const activeSegmentAt = (camera: Camera, timeMs = cursorMs) => indexes[camera.id]?.data?.segments.find(segment => {
    const start = Date.parse(segment.start);
    const end = Date.parse(segment.end);
    return timeMs >= start && timeMs < end;
  });

  useEffect(() => {
    setSelected(current => current.length
      ? current.filter(id => cameras.some(camera => camera.id === id)).slice(0, 4)
      : (() => {
        const referenceChannels = cameras.filter(camera => ['CAM-01', 'CAM-02', 'CAM-06', 'CAM-11'].includes(camera.code));
        return (referenceChannels.length ? referenceChannels : cameras).slice(0, 4).map(camera => camera.id);
      })());
  }, [cameras]);
  const selectedCameras = useMemo(() => selected.map(id => cameras.find(c => c.id === id)).filter((c): c is Camera => Boolean(c)), [selected, cameras]);
  const primaryCamera = selectedCameras[0];
  const clipCamera = selectedCameras.find(camera => camera.id === clipCameraId) || primaryCamera;
  const masterCamera = selectedCameras.find(camera => activeSegmentAt(camera) || sdStream?.cameraId === camera.id) || primaryCamera;
  const playbackBranches = useMemo(
    () => [...new Map(selectedCameras.map(camera => branches.find(branch => branch.id === camera.branch_id)).filter((branch): branch is Branch => Boolean(branch)).map(branch => [branch.id, branch])).values()],
    [selectedCameras, branches],
  );

  useEffect(() => {
    if (!selectedCameras.some(camera => camera.id === clipCameraId)) setClipCameraId(selectedCameras[0]?.id || '');
  }, [selectedCameras, clipCameraId]);

  useEffect(() => {
    if (!selectedCameras.length) {
      setIndexes({});
      return;
    }
    const controller = new AbortController();
    setIndexes(Object.fromEntries(selectedCameras.map(camera => [camera.id, { loading: true, error: '' }])));
    void Promise.all(selectedCameras.map(async camera => {
      const branch = branches.find(item => item.id === camera.branch_id);
      if (!branch) return [camera.id, { loading: false, error: 'Camera branch is missing.' }] as const;
      try {
        const data = await fetchRecordingIndex(branch, camera, day, branchCredentials[branch.id], controller.signal);
        return [camera.id, { loading: false, error: '', data }] as const;
      } catch (error) {
        if (controller.signal.aborted) return [camera.id, { loading: false, error: '' }] as const;
        return [camera.id, { loading: false, error: error instanceof Error ? error.message : 'Could not load recordings.' }] as const;
      }
    })).then(rows => {
      if (!controller.signal.aborted) setIndexes(Object.fromEntries(rows));
    });
    return () => controller.abort();
  }, [selectedCameras, branches, day, branchCredentials]);

  useEffect(() => () => {
    const active = sdStreamRef.current;
    if (!active) return;
    const branch = branchesRef.current.find(item => item.id === active.branchId);
    if (branch) void removeHikvisionPlaybackStream(branch, active.streamName).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!sdStream) return;
    if (sdStream.cameraId === selectedCameras[0]?.id && sdStream.day === day && sdStream.seekRevision === seekRevision) return;
    const branch = branches.find(item => item.id === sdStream.branchId);
    if (branch) void removeHikvisionPlaybackStream(branch, sdStream.streamName).catch(() => undefined);
    setSdStream(null);
  }, [selectedCameras, sdStream, branches, day, seekRevision]);

  const toggle = (id: string) => setSelected(current => current.includes(id)
    ? current.filter(x => x !== id)
    : current.length < 4 ? [...current, id] : [...current.slice(1), id]);

  const chooseTime = (event: MouseEvent<HTMLDivElement>, cameraId: string) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const offset = Math.max(0, Math.min(0.99999, (event.clientX - rect.left) / rect.width)) * timelineDurationSeconds;
    const total = Math.max(0, Math.min(86399, Math.floor(timelineStartSeconds + offset)));
    setClipCameraId(cameraId);
    setCursorSeconds(total);
    setSeekRevision(revision => revision + 1);
    if (cut) {
      if (!cutRange || cutRange.end !== null) setCutRange({ start: total, end: null });
      else setCutRange({ start: cutRange.start, end: total });
    }
  };
  const moveCursor = (next: number) => {
    setCursorSeconds(Math.max(0, Math.min(86399, next)));
    setSeekRevision(revision => revision + 1);
  };
  const currentIndexStatus = primaryCamera ? indexes[primaryCamera.id] : undefined;

  const saveBranchAccess = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const branchId = accessBranchId;
    if (!branchId) return;
    const existing = branchCredentials[branchId];
    if (accessUsername.trim() && accessPassword) {
      setBranchCredentials(current => ({ ...current, [branchId]: { username: accessUsername.trim(), password: accessPassword } }));
    } else if (existing && accessUsername.trim() === existing.username && !accessPassword) {
      // Keep the existing in-memory password if the operator only reviewed the modal.
    } else if (!accessUsername.trim() && !accessPassword) {
      setBranchCredentials(current => {
        const next = { ...current };
        delete next[branchId];
        return next;
      });
    } else {
      setAccessError('Enter both username and password, or clear both to use Tailscale ACL only.');
      return;
    }
    setAccessBranchId(null);
    setAccessUsername('');
    setAccessPassword('');
    setAccessError('');
  };

  const startSdPlayback = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!sdCamera) return;
    const branch = branches.find(item => item.id === sdCamera.branch_id);
    if (!branch) return setSdError('Camera branch is missing.');
    setSdBusy(true);
    setSdError('');
    const data = new FormData(event.currentTarget);
    const credentials = { username: String(data.get('camera_username')), password: String(data.get('camera_password')) };
    try {
      const endMs = Math.min(cursorMs + 15 * 60 * 1000, dayStartMs + 86400 * 1000);
      const stream = await createHikvisionPlaybackStream(
        branch,
        sdCamera,
        cursorMs,
        endMs,
        credentials,
      );
      setSdStream({ cameraId: sdCamera.id, streamName: stream.name, branchId: branch.id, host: stream.websocketHost, day, seekRevision, startMs: cursorMs });
      setSdCamera(null);
      setPlaying(true);
    } catch (error) {
      setSdError(error instanceof Error ? error.message : 'Could not start Hikvision SD-card playback.');
    } finally {
      setSdBusy(false);
    }
  };

  const stopSdPlayback = async () => {
    if (!sdStream) return;
    const active = sdStream;
    setSdStream(null);
    const branch = branches.find(item => item.id === active.branchId);
    if (branch) {
      try { await removeHikvisionPlaybackStream(branch, active.streamName); }
      catch (error) { setNotice(error instanceof Error ? error.message : 'Temporary go2rtc stream cleanup failed.'); }
    }
  };

  const exportClip = async () => {
    if (!clipCamera || !cutRange || cutRange.end === null || cutRange.start === cutRange.end) return;
    const branch = branches.find(item => item.id === clipCamera.branch_id);
    if (!branch) { setNotice('The selected camera has no branch archive configured.'); return; }
    const from = Math.min(cutRange.start, cutRange.end);
    const to = Math.max(cutRange.start, cutRange.end);
    if (to - from > 8 * 60 * 60) { setNotice('Branch PC clip exports are limited to eight hours per file.'); return; }
    setExporting(true);
    setNotice('');
    try {
      const result = await requestClipExport(
        branch,
        clipCamera,
        dayStartMs + from * 1000,
        dayStartMs + to * 1000,
        branchCredentials[branch.id],
      );
      startBrowserDownload(result.url, result.filename);
      setNotice(`Clip export started for ${clipCamera.code}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Clip export failed.');
    } finally {
      setExporting(false);
    }
  };

  const onMasterTime = (timeMs: number) => {
    const now = performance.now();
    if (now - lastClockUpdate.current < 500) return;
    lastClockUpdate.current = now;
    const next = Math.max(0, Math.min(86399, (timeMs - dayStartMs) / 1000));
    setCursorSeconds(next);
  };
  const labelTime = (seconds: number) => `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor(seconds % 3600 / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  const shiftCalendarMonth = (offset: number) => {
    const current = new Date(`${calendarMonth}-01T00:00:00`);
    current.setMonth(current.getMonth() + offset);
    setCalendarMonth(`${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}`);
  };
  const selectCalendarDate = (date: string) => {
    setDay(date);
    setCalendarMonth(date.slice(0, 7));
    setCursorSeconds(0);
    setSeekRevision(revision => revision + 1);
    setCutRange(null);
  };
  const clipReady = Boolean(clipCamera && cutRange && cutRange.end !== null && cutRange.start !== cutRange.end);

  return <div className="workspace">
    {sidebar ? <aside className="tree-panel playback-sidebar">
      <div className="panel-heading"><strong>Playback Channels</strong><button className="icon-button" aria-label="Collapse playback channels" onClick={() => setSidebar(false)}>‹</button></div>
      <div className="tree-list playback-tree">{branches.map(b => <details key={b.id} open><summary><span className="folder-mark">▣</span><span className="branch-label">{b.code} · {b.name}</span><span className="count-mono">{cameras.filter(c => c.branch_id === b.id && selected.includes(c.id)).length}/{cameras.filter(c => c.branch_id === b.id).length}</span></summary>
        <ul>{cameras.filter(c => c.branch_id === b.id).map(c => <li key={c.id} className={selected.includes(c.id) ? 'selected' : ''} onClick={() => toggle(c.id)}><input type="checkbox" checked={selected.includes(c.id)} readOnly/><span>{c.name}</span></li>)}</ul></details>)}</div>
      <div className="date-box"><div className="date-box-label"><CalendarDays size={13}/> RECORDING DATE</div>
        <div className="calendar-month-header"><button className="icon-button" aria-label="Previous month" onClick={()=>shiftCalendarMonth(-1)}><ChevronLeft size={14}/></button><strong>{new Date(`${calendarMonth}-01T00:00:00`).toLocaleDateString(undefined,{month:'long',year:'numeric'})}</strong><button className="icon-button" aria-label="Next month" onClick={()=>shiftCalendarMonth(1)}><ChevronRight size={14}/></button></div>
        <div className="calendar-weekdays">{['Su','Mo','Tu','We','Th','Fr','Sa'].map(label=><span key={label}>{label}</span>)}</div>
        <div className="calendar-days">{calendarDates.map(date=><button key={date.key} className={`${date.inMonth?'':'outside-month'} ${day===date.key?'is-selected':''}`} onClick={()=>selectCalendarDate(date.key)} aria-pressed={day===date.key} aria-label={date.key}>{date.label}</button>)}</div>
        <div className="calendar-status">{currentIndexStatus?.loading?<span><RefreshCw size={12}/> Loading archive index…</span>:currentIndexStatus?.error?<span className="archive-error"><AlertCircle size={12}/>{currentIndexStatus.error}</span>:<span><i className="recording-key"/>{currentIndexStatus?.data?.segments.length ?? 0} archived segments</span>}</div>
        {playbackBranches.length>0&&<div className="branch-access-list">{playbackBranches.map(branch=><button key={branch.id} className="control-button" onClick={()=>{setAccessUsername(branchCredentials[branch.id]?.username||'');setAccessPassword('');setAccessError('');setAccessBranchId(branch.id);}}><LockKeyhole size={12}/>{branch.code} {branchCredentials[branch.id]?'Access set':'Access'}</button>)}</div>}
      </div>
    </aside> : <button className="tree-reopen" onClick={() => setSidebar(true)} aria-label="Expand playback sidebar">›</button>}
    <main className="playback-main">
      <section className={`playback-grid ${layout === 1 ? 'one-up' : ''}`}>
        {(layout === 1 ? selectedCameras.slice(0,1) : selectedCameras.slice(0,4)).map((camera,index) => {
          const branch = branches.find(b => b.id === camera.branch_id);
          const segment = activeSegmentAt(camera);
          const isSd = sdStream?.cameraId === camera.id;
          const status = indexes[camera.id];
          return <article key={camera.id} className="playback-tile">
            <header><span className={`status-dot ${segment||isSd?'active-blue':status?.loading?'connecting-dot':'offline-dot'}`}/><strong>CH{index+1} · {branch?.code} {camera.name}</strong><span className="sync-tag">{isSd?'HIKVISION SD':segment?'ARCHIVE':'NO RECORDING'}</span></header>
            <div className="playback-image">
              {isSd&&branch&&sdStream?<div className="playback-stream-wrap"><CameraStream camera={camera} host={sdStream.host||branch.tailscale_domain} source={sdStream.streamName} muted playing={playing} playbackRate={speed} onTimeUpdate={seconds=>{if(camera.id===masterCamera?.id)onMasterTime(sdStream.startMs+seconds*1000);}}/><button className="control-button sd-stop-button" onClick={()=>void stopSdPlayback()}>Return to PC archive</button></div>:segment?<RecordedVideo segment={segment} cursorMs={cursorMs} seekRevision={seekRevision} playing={playing} speed={speed} isSyncMaster={camera.id===masterCamera?.id} sync={sync} onTimeUpdate={onMasterTime} onEnded={time=>onMasterTime(time)}/>:<div className="stream-state">
                <strong>{status?.loading?'SEARCHING BRANCH ARCHIVE':status?.error?'ARCHIVE UNAVAILABLE':'NO RECORDING AT THIS TIME'}</strong>
                <span>{status?.error||'The selected camera has no indexed MP4 segment at the playhead.'}</span>
                {camera.id===primaryCamera?.id&&camera.brand==='hikvision'&&camera.camera_local_ip&&!isSd&&<button className="primary-button sd-fallback-button" onClick={()=>{setSdError('');setSdCamera(camera);}}>Play Hikvision SD card</button>}
              </div>}
            </div>
            <footer><span>{day} {labelTime(cursorSeconds)}</span><span>{camera.resolution} · {segment?.filename|| (isSd?'SD CARD':'ARCHIVE SEARCH')}</span></footer>
          </article>;
        })}
        {selectedCameras.length === 0 && <div className="grid-empty">Choose cameras from Playback Channels to build a synchronized view.</div>}
      </section>
      <section className="timeline-panel">
        <div className="playback-controls">
          <div className="playback-left">
            <button className={`control-button ${layout===2?'is-active':''}`} onClick={() => setLayout(2)}>2x2</button><button className={`control-button ${layout===1?'is-active':''}`} onClick={() => setLayout(1)}>1x1</button>
            <button className={`control-button ${sync?'sync-on':''}`} onClick={() => setSync(!sync)}>{sync?'Sync On':'Sync Off'}</button>
          </div>
          <div className="transport"><button className="icon-button" onClick={() => moveCursor(cursorSeconds-10)} title="Reverse 10 seconds"><SkipBack size={16}/></button>
            <button className="play-button" onClick={() => setPlaying(value=>!value)}>{playing?<Pause size={16}/>:<Play size={16}/>} {playing?'Pause':'Play'}</button>
            <button className="icon-button" onClick={() => moveCursor(cursorSeconds+10)} title="Forward 10 seconds"><SkipForward size={16}/></button>
            <select aria-label="Playback speed" value={speed} onChange={e=>setSpeed(Number(e.target.value))}>{[0.5,1,2,4,8].map(value=><option key={value} value={value}>{value}x</option>)}</select>
          </div>
          <div className="playback-right"><div className="timeline-zoom-control" role="group" aria-label="Timeline zoom">{([24,6,1] as const).map(value=><button key={value} className={`control-button ${timelineZoom===value?'is-active':''}`} onClick={()=>setTimelineZoom(value)}>{value}h</button>)}</div><button className={`control-button ${cut?'is-active':''}`} onClick={()=>{setCut(!cut);setCutRange(null);setNotice(cut?'Clip selection cleared':'Click twice on a camera timeline to mark a branch clip range.')}}><Scissors size={14}/>{cut?'Cancel Cut':'Clip Cut'}</button><button className="control-button" disabled={!clipReady||exporting} onClick={()=>void exportClip()}>{exporting?<RefreshCw size={14}/>:<Download size={14}/>} {exporting?'Preparing…':'Download Clip'}</button></div>
        </div>
        {notice && <div className="notice-line">{notice}<button onClick={()=>setNotice('')}>Dismiss</button></div>}
        <div className="timeline-ruler"><div className="ruler-labels">{timelineTicks.map((tick,index)=><span key={`${tick}-${index}`}>{labelTime(tick).slice(0,5)}</span>)}</div>
          {selectedCameras.slice(0,4).map(camera=>{
            const rangeStart=cutRange?.end===null?null:cutRange?.start;
            const rangeEnd=cutRange?.end;
            const visibleCutStart=rangeStart===null||rangeStart===undefined||rangeEnd===null||rangeEnd===undefined?0:Math.max(timelineStartSeconds,Math.min(rangeStart,rangeEnd));
            const visibleCutEnd=rangeStart===null||rangeStart===undefined||rangeEnd===null||rangeEnd===undefined?0:Math.min(timelineStartSeconds+timelineDurationSeconds,Math.max(rangeStart,rangeEnd));
            return <div className={`track-row ${camera.id===clipCamera?.id?'clip-target':''}`} key={camera.id}><span className="track-name">{camera.code}</span><div className={`record-track ${cut?'cut-enabled':''}`} onClick={event=>chooseTime(event,camera.id)} role="slider" aria-label={`Timeline for ${camera.name}`} aria-valuemin={Math.floor(timelineStartSeconds)} aria-valuemax={Math.min(86399,Math.ceil(timelineStartSeconds+timelineDurationSeconds))} aria-valuenow={Math.floor(cursorSeconds)}>
              {indexes[camera.id]?.data?.segments.map((segment,index)=>{
                const segmentStart = (Date.parse(segment.start)-dayStartMs)/1000;
                const segmentEnd = (Date.parse(segment.end)-dayStartMs)/1000;
                const left = Math.max(0,segmentStart-timelineStartSeconds)/timelineDurationSeconds*100;
                const right = Math.min(timelineDurationSeconds,segmentEnd-timelineStartSeconds)/timelineDurationSeconds*100;
                if (right<=left) return null;
                return <span key={`${segment.url}-${index}`} className="recording-bar" title={`${labelTime(Math.max(0,segmentStart))}–${labelTime(Math.min(86399,segmentEnd))}`} style={{left:`${left}%`,width:`${right-left}%`}}/>;
              })}
              {cutRange&&cutRange.end!==null&&visibleCutEnd>visibleCutStart&&<span className="clip-range-mark" style={{left:`${(visibleCutStart-timelineStartSeconds)/timelineDurationSeconds*100}%`,width:`${(visibleCutEnd-visibleCutStart)/timelineDurationSeconds*100}%`}}/>}
              <span className="playhead" style={{left:`${Math.max(0,Math.min(100,(cursorSeconds-timelineStartSeconds)/timelineDurationSeconds*100))}%`}}/>
            </div></div>;
          })}
          <div className="scrub-readout"><Volume2 size={13}/><span>{day} {labelTime(cursorSeconds)}</span><FastForward size={13}/><span>{speed}x</span>{clipCamera&&<span>EXPORT TARGET · {clipCamera.code}</span>}{primaryCamera&&<span>{primaryCamera.code} · {currentIndexStatus?.data?.segments.length??0} segments</span>}</div>
        </div>
        <p className="api-disclaimer">Archive video and exports connect directly to the branch PC over HTTPS/Tailscale. Hikvision SD playback creates a temporary go2rtc RTSP source; its WebSocket connection relies on the tailnet ACL.</p>
      </section>
    </main>
    {accessBranchId&&<div className="dialog-scrim" onMouseDown={event=>{if(event.target===event.currentTarget)setAccessBranchId(null);}}><form className="device-dialog archive-access-dialog" onSubmit={saveBranchAccess}>
      <header><div><span className="eyebrow">DIRECT BRANCH ACCESS</span><h2>Branch archive authentication</h2></div><button type="button" className="icon-button" onClick={()=>setAccessBranchId(null)} aria-label="Close"><X size={17}/></button></header>
      <p>Use Tailscale ACL access by leaving both fields blank, or enter the branch archive’s Basic Auth username and password. Credentials stay in this browser tab only.</p>
      <label>Username<input value={accessUsername} onChange={event=>setAccessUsername(event.target.value)} autoComplete="username"/></label>
      <label>Password<input type="password" value={accessPassword} onChange={event=>setAccessPassword(event.target.value)} autoComplete="current-password"/></label>
      {accessError&&<div className="form-error"><AlertCircle size={14}/>{accessError}</div>}
      <small className="field-help"><ShieldCheck size={13}/>Basic Auth is sent only to the branch’s HTTPS archive API. go2rtc WebSocket playback requires Tailscale ACL access because browser WebSockets cannot set Authorization headers.</small>
      <footer><button type="button" className="control-button" onClick={()=>{const branchId=accessBranchId;if(branchId)setBranchCredentials(current=>{const next={...current};delete next[branchId];return next;});setAccessUsername('');setAccessPassword('');setAccessBranchId(null);setAccessError('');}}>Use Tailscale ACL</button><button type="button" className="control-button" onClick={()=>setAccessBranchId(null)}>Cancel</button><button className="primary-button"><KeyRound size={14}/>Save in this tab</button></footer>
    </form></div>}
    {sdCamera&&<div className="dialog-scrim" onMouseDown={event=>{if(event.target===event.currentTarget)setSdCamera(null);}}><form className="device-dialog archive-access-dialog" onSubmit={startSdPlayback}>
      <header><div><span className="eyebrow">HIKVISION SD-CARD FALLBACK</span><h2>{sdCamera.code} · {sdCamera.name}</h2></div><button type="button" className="icon-button" onClick={()=>setSdCamera(null)} aria-label="Close"><X size={17}/></button></header>
      <p>go2rtc will request the camera’s RTSP playback track starting at {new Date(cursorMs).toLocaleString()} for up to 15 minutes. Camera credentials are sent to the branch PC in the temporary stream request, are not saved, and should belong to a read-only camera account.</p>
      <label>Camera username<input name="camera_username" autoComplete="username" required/></label>
      <label>Camera password<input name="camera_password" type="password" autoComplete="current-password" required/></label>
      {sdError&&<div className="form-error"><AlertCircle size={14}/>{sdError}</div>}
      <small className="field-help"><LockKeyhole size={13}/>go2rtc REST and WebSocket requests use the branch Tailscale ACL. Browser WebSockets cannot send an Authorization header, so do not require go2rtc Basic Auth for this direct browser flow.</small>
      <footer><button type="button" className="control-button" onClick={()=>setSdCamera(null)}>Cancel</button><button className="primary-button" disabled={sdBusy}>{sdBusy?'Connecting…':<><Play size={14}/>Start SD playback</>}</button></footer>
    </form></div>}
  </div>;
}
