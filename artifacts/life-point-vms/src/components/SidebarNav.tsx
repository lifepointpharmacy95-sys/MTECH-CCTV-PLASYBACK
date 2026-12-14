import { Activity, BellRing, Camera, Database, History } from 'lucide-react';
export type Page = 'live'|'playback'|'events'|'devices';
export function SidebarNav({ page, onChange, eventCount }: { page: Page; onChange: (page: Page) => void; eventCount: number }) {
  const items = [
    { id: 'live' as const, label: 'Live', title: 'Live View', Icon: Camera },
    { id: 'playback' as const, label: 'Playback', title: 'Playback', Icon: History },
    { id: 'events' as const, label: 'Events', title: 'Events', Icon: BellRing },
    { id: 'devices' as const, label: 'Devices', title: 'Device Management', Icon: Database },
  ];
  return <nav aria-label="Primary VMS Navigation" className="nav-rail">
    <div className="rail-mark"><Activity size={17}/></div>
    {items.map(({ id, label, title, Icon }) => <button key={id} type="button" title={title} aria-current={page === id ? 'page' : undefined} className={`rail-link ${page === id ? 'active' : ''}`} onClick={() => onChange(id)}>
      <Icon size={19}/><span>{label}</span>{id === 'events' && eventCount > 0 && <b className="rail-badge">{eventCount}</b>}
    </button>)}
    <div className="rail-bottom"><span className="status-dot online-dot"/><small>24/7</small></div>
  </nav>;
}
