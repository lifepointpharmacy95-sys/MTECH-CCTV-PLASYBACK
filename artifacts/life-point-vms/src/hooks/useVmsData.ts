import { useCallback, useEffect, useState } from 'react';
import type { Branch, Camera } from '@/lib/roster';
import { demoBranches, demoCameras } from '@/lib/roster';
import { supabase, supabaseConfigured } from '@/lib/supabase';

export function useVmsData() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [loading, setLoading] = useState(true);
  const [authLoading, setAuthLoading] = useState(supabaseConfigured);
  const [error, setError] = useState('');
  const [user, setUser] = useState<{ email?: string } | null>(null);
  const [demo, setDemo] = useState(!supabaseConfigured);
  const refresh = useCallback(async () => {
    if (!supabase) { setBranches(demoBranches); setCameras(demoCameras); setDemo(true); setLoading(false); return; }
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      setError(sessionError.message);
      setLoading(false);
      return;
    }
    if (!session) {
      setBranches([]);
      setCameras([]);
      setError('');
      setDemo(false);
      setLoading(false);
      return;
    }
    setLoading(true); setError('');
    const [b, c] = await Promise.all([
      supabase.from('branches').select('*').order('code'),
      supabase.from('cameras').select('*').order('code'),
    ]);
    if (b.error || c.error) { setError(b.error?.message || c.error?.message || 'Unable to load VMS inventory.'); }
    else { setBranches(b.data ?? []); setCameras(c.data ?? []); setDemo(false); }
    setLoading(false);
  }, []);
  useEffect(() => {
    if (!supabase) {
      void refresh();
      setAuthLoading(false);
      return;
    }
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ? { email: session.user.email } : null);
      setAuthLoading(false);
      if (session) {
        window.setTimeout(() => void refresh(), 0);
      } else {
        setBranches([]);
        setCameras([]);
        setError('');
        setDemo(false);
        setLoading(false);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, [refresh]);
  const signIn = async (email: string, password: string) => {
    if (!supabase) return { error: 'Supabase is not configured.' };
    const { data, error: authError } = await supabase.auth.signInWithPassword({ email, password });
    if (!authError) {
      setUser(data.user ? { email: data.user.email } : null);
      setAuthLoading(false);
      await refresh();
    }
    return { error: authError?.message };
  };
  const signOut = async () => {
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) throw signOutError;
  };
  const saveBranch = async (row: Partial<Branch> & Pick<Branch,'code'|'name'>) => {
    if (demo) { setBranches(current => row.id ? current.map(x => x.id === row.id ? { ...x, ...row } : x) : [...current, { ...row, id: `demo-${Date.now()}`, tailscale_domain: row.tailscale_domain ?? null, archive_url: row.archive_url ?? null }]); return; }
    if (!user || !supabase) throw new Error('Sign in to manage devices.');
    const fields = { code: row.code, name: row.name, tailscale_domain: row.tailscale_domain, archive_url: row.archive_url };
    const { error: e } = row.id ? await supabase.from('branches').update(fields).eq('id', row.id) : await supabase.from('branches').insert(fields);
    if (e) throw e; await refresh();
  };
  const saveCamera = async (row: Partial<Camera> & Pick<Camera,'branch_id'|'code'|'name'|'zone'>) => {
    if (demo) { setCameras(current => row.id ? current.map(x => x.id === row.id ? { ...x, ...row } : x) : [...current, { ...row, id: `demo-${Date.now()}`, stream_key: row.stream_key ?? null, brand: row.brand ?? 'unknown', camera_local_ip: row.camera_local_ip ?? null, resolution: row.resolution ?? 'HD', online: row.online ?? false }]); return; }
    if (!user || !supabase) throw new Error('Sign in to manage devices.');
    const fields = { branch_id: row.branch_id, code: row.code, name: row.name, zone: row.zone, stream_key: row.stream_key, brand: row.brand ?? 'unknown', camera_local_ip: row.camera_local_ip ?? '', resolution: row.resolution, online: row.online };
    const { error: e } = row.id ? await supabase.from('cameras').update(fields).eq('id', row.id) : await supabase.from('cameras').insert(fields);
    if (e) throw e; await refresh();
  };
  const deleteBranch = async (id: string) => {
    if (demo) {
      setBranches(current => current.filter(branch => branch.id !== id));
      setCameras(current => current.filter(camera => camera.branch_id !== id));
      return;
    }
    if (!user || !supabase) throw new Error('Sign in to manage devices.');
    const { data, error: deleteError } = await supabase.from('branches').delete().eq('id', id).select('id');
    if (deleteError) throw deleteError;
    if (!data?.length) throw new Error('Branch was not deleted. Check your access, then refresh the inventory.');
    await refresh();
  };
  const deleteCamera = async (id: string) => {
    if (demo) {
      setCameras(current => current.filter(camera => camera.id !== id));
      return;
    }
    if (!user || !supabase) throw new Error('Sign in to manage devices.');
    const { data, error: deleteError } = await supabase.from('cameras').delete().eq('id', id).select('id');
    if (deleteError) throw deleteError;
    if (!data?.length) throw new Error('Camera was not deleted. Check your access, then refresh the inventory.');
    await refresh();
  };
  return { branches, cameras, loading, authLoading, error, demo, user, refresh, signIn, signOut, saveBranch, saveCamera, deleteBranch, deleteCamera };
}
