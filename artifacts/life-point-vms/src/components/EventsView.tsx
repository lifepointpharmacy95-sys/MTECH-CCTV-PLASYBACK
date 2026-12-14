import { useMemo, useState } from 'react';
import { AlertTriangle, Bell, Check, Filter, Search } from 'lucide-react';
import type { Branch, Camera } from '@/lib/roster';

export function EventsView({ cameras, branches, demo }: { cameras: Camera[]; branches: Branch[]; demo: boolean }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All events');
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const events = useMemo(() => cameras.filter(c => !c.online).map(c => ({ id: `offline-${c.id}`, camera: c, kind: 'Camera offline', severity: 'Critical', time: 'Live status', detail: `${branches.find(b=>b.id===c.branch_id)?.code} · ${c.name} is reporting offline` })), [cameras, branches]);
  const visible = events.filter(e => `${e.camera.name} ${e.detail} ${e.kind}`.toLowerCase().includes(query.toLowerCase()) && (filter === 'All events' || e.severity === filter));
  return <main className="content-view">
    <div className="view-heading"><div><span className="eyebrow">OPERATIONS / EVENT MONITOR</span><h1>Events</h1><p>Camera health alerts across all monitored branches.</p></div><div className="event-summary"><span className="status-dot offline-dot"/><strong>{events.filter(e=>!acknowledged.includes(e.id)).length}</strong><small>UNACKNOWLEDGED</small></div></div>
    {demo&&<div className="demo-banner"><span>DEMO MODE</span> Alerts below are derived from the demo camera roster. No event history service is configured.</div>}
    {!demo&&<div className="connected-banner"><span>CAMERA HEALTH VIEW</span> Showing current camera online flags only. Historical event ingestion and acknowledgements are not connected to a backend.</div>}
    <div className="event-tools"><label><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search camera or alert"/></label><label className="filter-control"><Filter size={14}/><select value={filter} onChange={e=>setFilter(e.target.value)}><option>All events</option><option>Critical</option></select></label></div>
    <div className="event-list">{visible.map(e=><article key={e.id} className={`event-card ${acknowledged.includes(e.id)?'acknowledged':''}`}><div className="event-severity"><AlertTriangle size={17}/></div><div className="event-copy"><div className="event-topline"><strong>{e.kind}</strong><span className="severity-chip">{e.severity}</span></div><p>{e.detail}</p><small>{e.camera.code} · {e.time}</small></div><button className="control-button" onClick={()=>setAcknowledged(current=>current.includes(e.id)?current.filter(id=>id!==e.id):[...current,e.id])}>{acknowledged.includes(e.id)?<><Bell size={14}/>Reopen</>:<><Check size={14}/>Acknowledge</>}</button></article>)}
      {!visible.length&&<div className="empty-panel"><Bell size={24}/><strong>{events.length?'No alerts match these filters':'No current camera health alerts'}</strong><span>New camera health events will appear here when available.</span></div>}
    </div>
  </main>;
}
