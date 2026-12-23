import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Clock3, UserRound, AlertCircle, KeyRound, LockKeyhole, LogOut } from 'lucide-react';
import { SidebarNav, type Page } from '@/components/SidebarNav';
import { LiveGrid } from '@/components/LiveGrid';
import { PlaybackView } from '@/components/PlaybackView';
import { EventsView } from '@/components/EventsView';
import { DevicesView } from '@/components/DevicesView';
import { useVmsData } from '@/hooks/useVmsData';
import { supabaseConfigured } from '@/lib/supabase';
import {
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient();

function PoweredByCredit({ className }: { className: string }) {
  return <div className={`powered-credit ${className}`}>
    <span>Powered by</span>
    <img src={`${import.meta.env.BASE_URL}mirrortech-logo.webp`} alt="MirrorTech I.T Solutions"/>
  </div>;
}

function Home() {
  const api = useVmsData();
  const logoSrc = `${import.meta.env.BASE_URL}lifepoint-logo.png`;
  const [page, setPage] = useState<Page>('live');
  const [selectedId, setSelectedId] = useState<string>();
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const [signOutBusy, setSignOutBusy] = useState(false);
  const selectCamera = useCallback((camera: { id: string } | undefined) => {
    setSelectedId(camera?.id);
  }, []);
  const [clock, setClock] = useState(() => new Date().toISOString().slice(0,19).replace('T',' '));
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date().toISOString().slice(0,19).replace('T',' ')), 1000);
    return () => clearInterval(timer);
  }, []);
  const handleSignIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError('');
    const data = new FormData(event.currentTarget);
    const result = await api.signIn(String(data.get('email')), String(data.get('password')));
    if (result.error) setLoginError(result.error);
    setLoginBusy(false);
  };
  const handleSignOut = async () => {
    setSignOutError('');
    setSignOutBusy(true);
    try {
      await api.signOut();
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Unable to sign out.');
    } finally {
      setSignOutBusy(false);
    }
  };
  if (import.meta.env.PROD && !supabaseConfigured) {
    return <div className="vms-shell dark"><div className="auth-gate"><div className="auth-card">
      <img className="auth-logo" src={logoSrc} alt="LifePoint Pharmacy"/>
      <span className="eyebrow">SECURE VIDEO MONITORING</span>
      <h1>Secure setup required</h1><p>This production build is locked until Supabase Auth is configured.</p>
      <small><LockKeyhole size={13}/>Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the Vercel build environment, then rebuild.</small>
      <PoweredByCredit className="auth-credit"/>
    </div></div></div>;
  }
  if (api.authLoading) {
    return <div className="vms-shell dark"><div className="auth-gate"><div className="auth-card"><img className="auth-logo" src={logoSrc} alt="LifePoint Pharmacy"/><span className="eyebrow">SECURE VIDEO MONITORING</span><h1>Verifying operator session</h1><p>Checking Supabase Auth before loading camera data.</p><PoweredByCredit className="auth-credit"/></div></div></div>;
  }
  if (supabaseConfigured && !api.user) {
    return <div className="vms-shell dark"><div className="auth-gate"><form className="auth-card" onSubmit={handleSignIn}>
      <img className="auth-logo" src={logoSrc} alt="LifePoint Pharmacy"/>
      <span className="eyebrow">SECURE VIDEO MONITORING</span>
      <h1>Operator sign in</h1><p>Sign in with your provisioned Supabase Auth account to open the camera console.</p>
      <label>Email<input type="email" name="email" autoComplete="username" required/></label>
      <label>Password<input type="password" name="password" autoComplete="current-password" required/></label>
      {loginError&&<div className="form-error"><AlertCircle size={14}/>{loginError}</div>}
      <button className="primary-button" disabled={loginBusy}>{loginBusy?'Signing in…':<><KeyRound size={14}/>Sign in securely</>}</button>
      <small><LockKeyhole size={13}/>An administrator adds operators in Supabase Auth → Users. Public sign-up is disabled.</small>
      <PoweredByCredit className="auth-credit"/>
    </form></div></div>;
  }
  const selected = api.cameras.find(c => c.id === selectedId);
  const eventCount = api.cameras.filter(c => !c.online).length;
  return <div className="vms-shell dark">
    <header className="app-header">
      <div className="brand-cluster"><img className="header-logo" src={logoSrc} alt="LifePoint Pharmacy"/><span className="header-separator"/>
        <div className="online-chip"><i className="status-dot online-dot"/>{api.cameras.filter(c=>c.online).length} / {api.cameras.length} ENABLED</div>{api.demo&&<span className="demo-mini">DEMO</span>}
      </div>
      <div className="header-right"><PoweredByCredit className="header-credit"/><div className="clock-chip"><Clock3 size={14}/><time>{clock}</time></div><div className="operator-chip"><UserRound size={16}/><span>{api.user?.email||'SOC Operator'}</span></div>{api.user&&<button className="control-button header-signout" type="button" onClick={()=>void handleSignOut()} disabled={signOutBusy} aria-label="Sign out of the operator console"><LogOut size={13}/>{signOutBusy?'Signing out…':'Sign out'}</button>}</div>
    </header>
    {signOutError&&<div className="shell-error" role="alert"><AlertCircle size={15}/>{signOutError}<button type="button" onClick={()=>setSignOutError('')}>Dismiss</button></div>}
    <div className="app-body"><SidebarNav page={page} onChange={setPage} eventCount={eventCount}/>
      <section className="page-content">
        {api.error&&page!=='devices'&&<div className="shell-error"><AlertCircle size={15}/>{api.error}<button onClick={()=>void api.refresh()}>Retry</button></div>}
        {page==='live'&&<LiveGrid cameras={api.cameras} branches={api.branches} loading={api.loading} selectedId={selectedId} onSelect={selectCamera} operatorKey={api.user?.email ?? 'demo'}/>}
        {page==='playback'&&<PlaybackView cameras={api.cameras} branches={api.branches}/>}
        {page==='events'&&<EventsView cameras={api.cameras} branches={api.branches} demo={api.demo}/>}
        {page==='devices'&&<DevicesView api={api}/>}
      </section>
    </div>
    {selected&&page==='live'&&<div className="selected-camera-status"><span className="status-dot online-dot"/>SELECTED · {selected.code} / {selected.name}</div>}
    {api.loading&&<div className="load-indicator" aria-label="Loading inventory"><span/><span/><span/></div>}
  </div>;
}

function Router() {
  return (
    // Keep a shared shell (sidebar, navbar) outside the boundary so it
    // survives a page crash.
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Home} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
