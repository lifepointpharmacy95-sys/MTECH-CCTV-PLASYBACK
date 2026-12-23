import { useState } from 'react';
import type { FormEvent } from 'react';
import { AlertCircle, Camera, CirclePlus, Edit3, KeyRound, LockKeyhole, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { Branch, Camera as CameraType } from '@/lib/roster';

type DataApi = {
  branches: Branch[]; cameras: CameraType[]; demo: boolean; user: {email?:string}|null; loading: boolean; error: string;
  refresh: ()=>Promise<void>; signIn: (email:string,password:string)=>Promise<{error?:string}>;
  saveBranch: (row: Partial<Branch>&Pick<Branch,'code'|'name'>)=>Promise<void>;
  saveCamera: (row: Partial<CameraType>&Pick<CameraType,'branch_id'|'code'|'name'|'zone'>)=>Promise<void>;
  deleteBranch: (id: string)=>Promise<void>;
  deleteCamera: (id: string)=>Promise<void>;
};
export function DevicesView({ api }: { api: DataApi }) {
  const [tab,setTab]=useState<'branches'|'cameras'>('cameras');
  const [editor,setEditor]=useState<{kind:'branch'|'camera'; row?: Branch|CameraType}|null>(null);
  const [branchToDelete,setBranchToDelete]=useState<Branch|null>(null);
  const [cameraToDelete,setCameraToDelete]=useState<CameraType|null>(null);
  const [login,setLogin]=useState(false);
  const [formError,setFormError]=useState('');
  const [saving,setSaving]=useState(false);
  const requireAuth = () => {
    if (!api.demo && !api.user) { setLogin(true); setFormError('Sign in with Supabase Auth to manage inventory.'); return false; }
    return true;
  };
  const save = async (e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault(); setFormError(''); setSaving(true);
    const data=new FormData(e.currentTarget);
    try {
       if(editor?.kind==='branch') await api.saveBranch({ ...(editor.row as Branch|undefined), code:String(data.get('code')), name:String(data.get('name')), tailscale_domain:String(data.get('tailscale_domain')), archive_url:String(data.get('archive_url')) });
       else if(editor?.kind==='camera') await api.saveCamera({ ...(editor.row as CameraType|undefined), branch_id:String(data.get('branch_id')), code:String(data.get('code')), name:String(data.get('name')), zone:String(data.get('zone')), stream_key:String(data.get('stream_key')), brand:String(data.get('brand')) as CameraType['brand'], camera_local_ip:String(data.get('camera_local_ip')), resolution:String(data.get('resolution')), online:data.get('online')==='on' });
      setEditor(null);
    } catch(err) { setFormError(err instanceof Error?err.message:'Unable to save this record.'); }
    setSaving(false);
  };
  const signIn = async(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();setFormError('');const f=new FormData(e.currentTarget);const result=await api.signIn(String(f.get('email')),String(f.get('password')));if(result.error)setFormError(result.error);else setLogin(false);};
  const deleteBranch = async()=>{
    if(!branchToDelete)return;
    if(!requireAuth())return;
    setFormError('');
    setSaving(true);
    try{
      await api.deleteBranch(branchToDelete.id);
      setBranchToDelete(null);
    }catch(err){
      setFormError(err instanceof Error?err.message:'Unable to delete this branch.');
    }finally{
      setSaving(false);
    }
  };
  const deleteCamera = async()=>{
    if(!cameraToDelete)return;
    if(!requireAuth())return;
    setFormError('');
    setSaving(true);
    try{
      await api.deleteCamera(cameraToDelete.id);
      setCameraToDelete(null);
    }catch(err){
      setFormError(err instanceof Error?err.message:'Unable to delete this camera.');
    }finally{
      setSaving(false);
    }
  };
  const branchCameraCount = branchToDelete ? api.cameras.filter(camera=>camera.branch_id===branchToDelete.id).length : 0;
  return <main className="content-view">
    <div className="view-heading"><div><span className="eyebrow">CONFIGURATION / INVENTORY</span><h1>Device Management</h1><p>Maintain branch connections and camera stream configuration.</p></div><div className="view-actions"><button className="control-button" onClick={()=>void api.refresh()}><RefreshCw size={14}/>Refresh</button></div></div>
    <div className={`mode-banner ${api.demo?'demo-banner':'connected-banner'}`}>{api.demo?<><span>DEMO MODE</span> Changes are held in this preview only and are not sent to Supabase.</>:<><span>SUPABASE CONNECTED</span> Changes require an authenticated Supabase session; policies remain enforced by your project.</>}</div>
    {api.error&&<div className="error-banner"><AlertCircle size={16}/>{api.error}<button onClick={()=>void api.refresh()}>Retry</button></div>}
    <div className="device-toolbar"><div className="tab-switch"><button className={tab==='cameras'?'chosen':''} onClick={()=>setTab('cameras')}><Camera size={14}/>Cameras <b>{api.cameras.length}</b></button><button className={tab==='branches'?'chosen':''} onClick={()=>setTab('branches')}>Branches <b>{api.branches.length}</b></button></div><button className="primary-button" onClick={()=>{if(requireAuth()){setFormError('');setEditor({kind:tab==='branches'?'branch':'camera'});}}}><Plus size={15}/>Add {tab==='branches'?'branch':'camera'}</button></div>
     {api.loading?<div className="loading-list">{[1,2,3,4].map(x=><div key={x}/>)}</div>:tab==='branches'?<div className="inventory-list">{api.branches.map(b=><article className="inventory-row" key={b.id}><div className="inventory-icon"><LockKeyhole size={17}/></div><div className="inventory-main"><strong>{b.code} · {b.name}</strong><small>{api.cameras.filter(c=>c.branch_id===b.id).length} cameras · {b.tailscale_domain||'Tailscale host not configured'} · {b.archive_url||'archive URL uses the HTTPS host'}</small></div><span className={`config-status ${b.tailscale_domain?'configured':'missing'}`}>{b.tailscale_domain?'HOST READY':'HOST REQUIRED'}</span><button className="icon-button" aria-label={`Edit branch ${b.code}`} onClick={()=>{if(requireAuth()){setFormError('');setEditor({kind:'branch',row:b});}}}><Edit3 size={15}/></button><button className="icon-button branch-delete-button" type="button" aria-label={`Delete branch ${b.code}`} title="Delete branch and its linked camera records" onClick={()=>{if(requireAuth()){setFormError('');setBranchToDelete(b);}}}><Trash2 size={15}/></button></article>)}{!api.branches.length&&<EmptyInventory label="No branches in the inventory" detail="Add a branch to begin configuring cameras."/>}</div>:<div className="inventory-list">{api.cameras.map(c=><article className="inventory-row" key={c.id}><div className={`inventory-icon ${c.online?'green-icon':'red-icon'}`}><Camera size={17}/></div><div className="inventory-main"><strong>{api.branches.find(b=>b.id===c.branch_id)?.code||'UNASSIGNED'} · {c.name}</strong><small>{c.code} · {c.zone} · {c.resolution} · {c.brand||'unknown'} · {c.camera_local_ip||'local IP not configured'} · {api.branches.find(b=>b.id===c.branch_id)?.tailscale_domain||'host missing'} / {c.stream_key||'stream key missing'}</small></div><span className={`config-status ${c.online?'configured':'missing'}`}>{c.online?'ONLINE':'OFFLINE'}</span><button className="icon-button" aria-label={`Edit camera ${c.code}`} onClick={()=>{if(requireAuth()){setFormError('');setEditor({kind:'camera',row:c});}}}><Edit3 size={15}/></button><button className="icon-button branch-delete-button" type="button" aria-label={`Delete camera ${c.code}`} title="Delete camera record from Devices" onClick={()=>{if(requireAuth()){setFormError('');setCameraToDelete(c);}}}><Trash2 size={15}/></button></article>)}{!api.cameras.length&&<EmptyInventory label="No cameras in the inventory" detail="Add a camera after creating or selecting a branch."/>}</div>}
    {formError&&!editor&&!login&&<div className="error-banner"><AlertCircle size={16}/>{formError}<button onClick={()=>setFormError('')}>Dismiss</button></div>}
     {(editor||login)&&<div className="dialog-scrim" onMouseDown={e=>{if(e.target===e.currentTarget){setEditor(null);setLogin(false);setFormError('');}}}><section className="device-dialog"><header><div><span className="eyebrow">{login?'SECURE ACCESS':'INVENTORY RECORD'}</span><h2>{login?'Operator sign in':`${editor?.row?'Edit':'Add'} ${editor?.kind}`}</h2></div><button className="icon-button" onClick={()=>{setEditor(null);setLogin(false);setFormError('');}}><X size={18}/></button></header>
      {login?<form onSubmit={signIn} className="edit-form"><label>Email<input type="email" name="email" required autoComplete="username"/></label><label>Password<input type="password" name="password" required autoComplete="current-password"/></label><p className="auth-note"><KeyRound size={15}/>Uses the configured Supabase Auth project. No local credentials are stored.</p>{formError&&<div className="form-error">{formError}</div>}<button className="primary-button" type="submit">Sign in</button></form>:
       <form onSubmit={save} className="edit-form">{editor?.kind==='branch'?<><label>Branch code<input name="code" required defaultValue={(editor.row as Branch|undefined)?.code} placeholder="LP-08"/></label><label>Branch name<input name="name" required defaultValue={(editor.row as Branch|undefined)?.name} placeholder="Branch name"/></label><label>Tailscale host<input name="tailscale_domain" defaultValue={(editor.row as Branch|undefined)?.tailscale_domain||''} placeholder="branch-host.tailnet.ts.net"/></label><label>Archive HTTPS base URL<input name="archive_url" type="url" defaultValue={(editor.row as Branch|undefined)?.archive_url||''} placeholder="https://branch-host.tailnet.ts.net"/><small className="field-help">Leave blank to use the branch Tailscale host on HTTPS port 443.</small></label></>:<><label>Branch<select name="branch_id" required defaultValue={(editor?.row as CameraType|undefined)?.branch_id||api.branches[0]?.id}>{api.branches.map(b=><option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</select></label><div className="form-pair"><label>Camera code<input name="code" required defaultValue={(editor?.row as CameraType|undefined)?.code} placeholder="CAM-21"/></label><label>Stream key<input name="stream_key" defaultValue={(editor?.row as CameraType|undefined)?.stream_key||''} placeholder="go2rtc stream key"/></label></div><label>Camera name<input name="name" required defaultValue={(editor?.row as CameraType|undefined)?.name} placeholder="Camera location"/></label><label>Zone<input name="zone" required defaultValue={(editor?.row as CameraType|undefined)?.zone} placeholder="Front counter"/></label><div className="form-pair"><label>Camera brand<select name="brand" defaultValue={(editor?.row as CameraType|undefined)?.brand||'unknown'}><option value="unknown">Not set</option><option value="hikvision">Hikvision</option><option value="ezviz">EZVIZ</option></select></label><label>Camera local IP<input name="camera_local_ip" defaultValue={(editor?.row as CameraType|undefined)?.camera_local_ip||''} placeholder="192.168.1.64"/></label></div><div className="form-pair"><label>Resolution<select name="resolution" defaultValue={(editor?.row as CameraType|undefined)?.resolution||'HD'}><option>HD</option><option>SD</option><option>4K</option></select></label><label className="check-label"><input type="checkbox" name="online" defaultChecked={(editor?.row as CameraType|undefined)?.online??true}/> Mark online</label></div></>}{formError&&<div className="form-error">{formError}</div>}<footer><button type="button" className="control-button" onClick={()=>setEditor(null)}>Cancel</button><button className="primary-button" disabled={saving}>{saving?'Saving…':<><CirclePlus size={15}/>Save record</>}</button></footer></form>}
    </section></div>}
    {branchToDelete&&<div className="dialog-scrim" onMouseDown={event=>{if(event.target===event.currentTarget&&!saving){setBranchToDelete(null);setFormError('');}}}><section className="device-dialog delete-branch-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-branch-title" aria-describedby="delete-branch-description">
      <header><div><span className="eyebrow">DELETE INVENTORY RECORD</span><h2 id="delete-branch-title">Delete {branchToDelete.code}?</h2></div><button className="icon-button" type="button" disabled={saving} onClick={()=>{setBranchToDelete(null);setFormError('');}} aria-label="Close confirmation"><X size={18}/></button></header>
      <div className="delete-branch-copy" id="delete-branch-description"><p>This removes <strong>{branchToDelete.name}</strong> and {branchCameraCount} linked {branchCameraCount===1?'camera':'cameras'} from the VMS inventory.</p><p>Recordings and files stored on the branch PC will not be deleted.</p></div>
      {formError&&<div className="form-error" role="alert">{formError}</div>}
      <footer><button type="button" className="control-button" disabled={saving} onClick={()=>{setBranchToDelete(null);setFormError('');}}>Cancel</button><button type="button" className="danger-button" disabled={saving} onClick={()=>void deleteBranch()}><Trash2 size={14}/>{saving?'Deleting…':'Delete branch and cameras'}</button></footer>
    </section></div>}
     {cameraToDelete&&<div className="dialog-scrim" onMouseDown={event=>{if(event.target===event.currentTarget&&!saving){setCameraToDelete(null);setFormError('');}}}><section className="device-dialog delete-branch-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-camera-title" aria-describedby="delete-camera-description">
       <header><div><span className="eyebrow">DELETE INVENTORY RECORD</span><h2 id="delete-camera-title">Delete {cameraToDelete.code}?</h2></div><button className="icon-button" type="button" disabled={saving} onClick={()=>{setCameraToDelete(null);setFormError('');}} aria-label="Close confirmation"><X size={18}/></button></header>
       <div className="delete-branch-copy" id="delete-camera-description"><p>This removes <strong>{cameraToDelete.name}</strong> from the VMS Devices inventory. It does not delete recordings or files stored on the branch PC.</p><p>The camera will no longer appear in the Live or Playback camera lists.</p></div>
       {formError&&<div className="form-error" role="alert">{formError}</div>}
       <footer><button type="button" className="control-button" disabled={saving} onClick={()=>{setCameraToDelete(null);setFormError('');}}>Cancel</button><button type="button" className="danger-button" disabled={saving} onClick={()=>void deleteCamera()}><Trash2 size={14}/>{saving?'Deleting…':'Delete camera record'}</button></footer>
     </section></div>}
  </main>;
}
function EmptyInventory({label,detail}:{label:string;detail:string}){return <div className="empty-panel"><Camera size={24}/><strong>{label}</strong><span>{detail}</span></div>;}
