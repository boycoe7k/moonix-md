import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type AvatarId = 'sprout' | 'orb' | 'mecha' | 'ghost' | 'pixel';
type Theme = 'light' | 'dark' | 'system';
type Settings = { timezone: string; language: string; prefix: string; avatarId: AvatarId; theme: Theme };
type Account = { phone: string; slot?: number | null; settings?: Settings };
type Session = { slot: number; connection: string; pairingCode?: string | null; name?: string | null; botId?: string | null; lastUpdate?: string } | null;
type Command = { name: string; category: string; enabled: boolean };
type DbFile = { name: string; records: number; location: string };
type DatabaseSummary = { slot: number; files: DbFile[]; totalRecords: number; connection: string; lastUpdate?: string } | null;
type AdminSession = { slot: number; connection: string; paired: boolean; name?: string | null; botId?: string | null; lastUpdate?: string | null };
type Archive = { id: string; slot: number; createdAt: number; hasAuth: boolean; hasData: boolean; accountPhone?: string | null };

const defaults: Settings = { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', language: 'en', prefix: '.', avatarId: 'sprout', theme: 'light' };
const languages = [
  ['en', 'English'], ['zh', 'Chinese (Simplified)'], ['ja', 'Japanese'], ['sn', 'Shona'], ['fr', 'French'], ['es', 'Spanish'],
  ['pt', 'Portuguese'], ['de', 'German'], ['it', 'Italian'], ['hi', 'Hindi'], ['ar', 'Arabic'], ['sw', 'Swahili'],
  ['nd', 'Ndebele'], ['zu', 'Zulu'], ['ko', 'Korean'], ['tr', 'Turkish'],
] as const;
const favoriteZones = ['Africa/Harare', 'UTC', 'Africa/Johannesburg', 'Africa/Nairobi', 'Africa/Lagos', 'Europe/London', 'Europe/Paris', 'Asia/Tokyo', 'Asia/Shanghai', 'Asia/Kolkata', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney'];
const allZones = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') || [];
const zones = Array.from(new Set([...favoriteZones, ...allZones]));
const zoneLabel = (zone: string) => zone === 'Africa/Harare' ? 'Africa/Harare — Zimbabwe / CAT' : zone;
const avatars: { id: AvatarId; label: string }[] = [
  { id: 'sprout', label: 'Sprout' }, { id: 'orb', label: 'Orbit' }, { id: 'mecha', label: 'Mecha' }, { id: 'ghost', label: 'Ghost' }, { id: 'pixel', label: 'Pixel' },
];
const primaryNav = ['Home', 'Commands', 'Settings', 'Account'];
const drawerNav = ['Home', 'Commands', 'Databases', 'Settings', 'Account', 'Admin'];

function Mascot({ id, size = 58 }: { id: AvatarId; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 64 64', fill: 'none', role: 'img' as const, 'aria-label': `${id} mascot` };
  if (id === 'sprout') return <svg {...common}><path d="M32 53V31" stroke="#315b26" strokeWidth="4" strokeLinecap="round"/><path d="M31 31C14 31 10 20 12 11c13-1 22 4 22 17" fill="#b9f64a" stroke="#315b26" strokeWidth="2.5"/><path d="M34 28c1-13 10-18 19-17 1 12-5 20-19 20" fill="#8cdd3c" stroke="#315b26" strokeWidth="2.5"/><path d="M18 54h29" stroke="#315b26" strokeWidth="4" strokeLinecap="round"/></svg>;
  if (id === 'orb') return <svg {...common}><circle cx="32" cy="32" r="23" fill="#c6baff" stroke="#372d65" strokeWidth="3"/><ellipse cx="32" cy="33" rx="13" ry="7" fill="#fff"/><circle cx="32" cy="33" r="4" fill="#5745b4"/><path d="M10 29c8-9 36-13 45-2" stroke="#fff" strokeWidth="3" strokeLinecap="round"/><circle cx="47" cy="17" r="3" fill="#fff"/></svg>;
  if (id === 'mecha') return <svg {...common}><path d="M19 18 13 10m32 8 6-8M16 24h32v24H16z" fill="#83e3d5" stroke="#174d49" strokeWidth="3" strokeLinejoin="round"/><rect x="21" y="29" width="7" height="7" rx="2" fill="#174d49"/><rect x="36" y="29" width="7" height="7" rx="2" fill="#174d49"/><path d="M25 42h14M9 31h7m32 0h7M24 48v7m16-7v7" stroke="#174d49" strokeWidth="3" strokeLinecap="round"/></svg>;
  if (id === 'ghost') return <svg {...common}><path d="M14 51V31a18 18 0 0 1 36 0v20l-8-5-7 5-7-5-8 5z" fill="#ffc0b0" stroke="#733f3a" strokeWidth="3" strokeLinejoin="round"/><circle cx="26" cy="31" r="2.7" fill="#733f3a"/><circle cx="39" cy="31" r="2.7" fill="#733f3a"/><path d="M27 40q5 5 10 0" stroke="#733f3a" strokeWidth="2.5" strokeLinecap="round"/></svg>;
  return <svg {...common}><path d="M16 15h32v34H16z" fill="#ffdb75" stroke="#55431a" strokeWidth="3"/><path d="M22 22h7v7h-7zm13 0h7v7h-7zM27 36h10v6H27z" fill="#55431a"/><path d="M10 24h6m32 0h6M23 49v5m18-5v5" stroke="#55431a" strokeWidth="3" strokeLinecap="round"/></svg>;
}

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) throw new Error(data.error || data.message || `Request failed (${res.status})`);
  return data as T;
}

function App() {
  const [account, setAccount] = useState<Account | null>(null);
  const [session, setSession] = useState<Session>(null);
  const [settings, setSettings] = useState<Settings>(defaults);
  const [tab, setTab] = useState('Home');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('register');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [generated, setGenerated] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [commands, setCommands] = useState<Command[]>([]);
  const [query, setQuery] = useState('');
  const [database, setDatabase] = useState<DatabaseSummary>(null);
  const [dbMessage, setDbMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dark, setDark] = useState(false);
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [adminAuthed, setAdminAuthed] = useState(false);
  const [adminOnly, setAdminOnly] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminNumber, setAdminNumber] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminSessions, setAdminSessions] = useState<AdminSession[]>([]);
  const [archives, setArchives] = useState<Archive[]>([]);
  const [adminBusy, setAdminBusy] = useState(false);

  useEffect(() => {
    api<{ account: Account; session: Session }>('/api/portal/me').then(data => {
      setAccount(data.account);
      setSession(data.session);
      setSettings({ ...defaults, ...(data.account.settings || {}) });
      setPairCode(data.session?.pairingCode || '');
    }).catch(() => {});
    api('/api/portal/admin/me').then(() => setAdminAuthed(true)).catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark || settings.theme === 'dark' ? 'dark' : 'light';
  }, [dark, settings.theme]);

  useEffect(() => {
    if (!account || adminOnly) return;
    api<{ commands: Command[] }>('/api/portal/commands').then(data => setCommands(data.commands || [])).catch(err => setError(err.message));
  }, [account, adminOnly]);

  useEffect(() => {
    if (!account || adminOnly) return;
    const refresh = async () => {
      try {
        const data = await api<{ account: Account; session: Session }>('/api/portal/me');
        setSession(data.session);
        setPairCode(data.session?.pairingCode || '');
      } catch { /* keep the dashboard usable while the network reconnects */ }
    };
    const timer = window.setInterval(refresh, 3500);
    return () => window.clearInterval(timer);
  }, [account, adminOnly]);

  useEffect(() => {
    if (tab !== 'Databases' || !account || adminOnly) return;
    api<{ database: DatabaseSummary; message?: string }>('/api/portal/databases').then(data => {
      setDatabase(data.database);
      setDbMessage(data.message || '');
    }).catch(err => setError(err.message));
  }, [tab, account, adminOnly]);

  useEffect(() => {
    if (tab !== 'Admin' || !adminAuthed) return;
    loadAdminData();
  }, [tab, adminAuthed]);

  const filtered = useMemo(() => commands.filter(command => `${command.name} ${command.category}`.toLowerCase().includes(query.toLowerCase())), [commands, query]);
  const connected = session?.connection === 'open';
  const updateSetting = (key: keyof Settings, value: string) => setSettings(current => ({ ...current, [key]: value } as Settings));
  const go = (name: string) => { setTab(name); setDrawerOpen(false); setError(''); setNotice(''); };

  async function submitAuth(event: React.FormEvent) {
    event.preventDefault(); setLoading(true); setError(''); setNotice(''); setGenerated('');
    try {
      if (authMode === 'register') {
        const data = await api<{ account: Account; password?: string }>('/api/portal/register', 'POST', {
          phone, password: password || undefined, timezone: settings.timezone, language: settings.language,
          prefix: settings.prefix, avatarId: settings.avatarId, theme: settings.theme,
        });
        setAccount(data.account); setSettings({ ...defaults, ...(data.account.settings || {}) });
        if (data.password) setGenerated(data.password);
      } else {
        await api('/api/portal/login', 'POST', { phone, password });
        const data = await api<{ account: Account; session: Session }>('/api/portal/me');
        setAccount(data.account); setSession(data.session); setSettings({ ...defaults, ...(data.account.settings || {}) });
        setPairCode(data.session?.pairingCode || '');
      }
      const result = await api<{ slot: number; code?: string | null; connection?: string }>('/api/portal/pair', 'POST', {});
      if (result.code) setPairCode(result.code);
      const fresh = await api<{ account: Account; session: Session }>('/api/portal/me');
      setSession(fresh.session); setPairCode(fresh.session?.pairingCode || result.code || '');
      setTab('Home');
    } catch (err) { setError(err instanceof Error ? err.message : 'Something went wrong.'); }
    finally { setLoading(false); }
  }

  async function pairAgain() {
    setLoading(true); setError('');
    try {
      const result = await api<{ code?: string | null; connection?: string }>('/api/portal/pair', 'POST', {});
      if (result.code) setPairCode(result.code);
      const fresh = await api<{ session: Session }>('/api/portal/me');
      setSession(fresh.session); setPairCode(fresh.session?.pairingCode || result.code || '');
      if (result.connection === 'open') setNotice('Your WhatsApp session is already connected.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not create a pairing code.'); }
    finally { setLoading(false); }
  }

  async function saveSettings() {
    setLoading(true); setError(''); setNotice('');
    try {
      const data = await api<{ settings: Settings }>('/api/portal/settings', 'PATCH', settings);
      setSettings({ ...settings, ...data.settings }); setDark(data.settings.theme === 'dark'); setNotice('Your preferences are saved and synced to your session.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save settings.'); }
    finally { setLoading(false); }
  }

  async function toggleCommand(command: Command) {
    const previous = commands;
    const next = commands.map(item => item.name === command.name ? { ...item, enabled: !item.enabled } : item);
    setCommands(next);
    try { await api('/api/portal/commands', 'PATCH', { disabledCommands: next.filter(item => !item.enabled).map(item => item.name) }); }
    catch (err) { setCommands(previous); setError(err instanceof Error ? err.message : 'Could not update commands.'); }
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault(); setLoading(true); setError(''); setNotice('');
    try { await api('/api/portal/password', 'POST', { currentPassword: currentPass, newPassword: newPass }); setCurrentPass(''); setNewPass(''); setNotice('Password updated successfully.'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not update password.'); }
    finally { setLoading(false); }
  }

  async function signOut() {
    setLoading(true);
    try { await api('/api/portal/logout', 'POST', {}); setAccount(null); setSession(null); setPairCode(''); setPassword(''); setGenerated(''); setAuthMode('login'); setTab('Home'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not sign out.'); }
    finally { setLoading(false); }
  }

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setNotice('Copied to clipboard.'); }
    catch { setNotice('Clipboard access is unavailable; select and copy the text.'); }
  }

  async function submitAdminLogin(event: React.FormEvent) {
    event.preventDefault(); setAdminBusy(true); setError('');
    try {
      await api('/api/portal/admin/login', 'POST', { email: adminEmail, number: adminNumber, password: adminPassword });
      setAdminPassword(''); setAdminAuthed(true); setNotice('Administrator session started.');
      if (!account) { setAdminOnly(true); setAccount({ phone: 'Administrator', settings: defaults }); setSettings(defaults); }
      setTab('Admin');
    } catch (err) { setError(err instanceof Error ? err.message : 'Admin sign-in failed.'); }
    finally { setAdminBusy(false); }
  }

  async function loadAdminData() {
    setAdminBusy(true);
    try {
      const data = await api<{ sessions: AdminSession[]; archives: Archive[] }>('/api/portal/admin/sessions');
      setAdminSessions(data.sessions || []); setArchives(data.archives || []);
    } catch (err) {
      if (err instanceof Error && err.message.includes('Admin authentication')) setAdminAuthed(false);
      else setError(err instanceof Error ? err.message : 'Could not load sessions.');
    } finally { setAdminBusy(false); }
  }

  async function adminAction(slot: number, action: 'restart' | 'reset' | 'delete' | 'restore') {
    const prompts: Record<typeof action, string> = {
      restart: `Restart session ${slot}? The bot will briefly disconnect and reconnect.`,
      reset: `Reset session ${slot}'s chat, group and user databases? WhatsApp pairing credentials will remain.`,
      delete: `Archive and delete session ${slot}? Its saved data and WhatsApp credentials will be moved to a restorable archive.`,
      restore: `Restore the newest archive for session ${slot}? The slot must be empty.`,
    };
    if (!window.confirm(prompts[action])) return;
    setAdminBusy(true); setError('');
    try {
      await api(`/api/portal/admin/sessions/${slot}/${action}`, 'POST', {});
      await loadAdminData(); setNotice(`Session ${slot}: ${action} completed.`);
    } catch (err) { setError(err instanceof Error ? err.message : `Could not ${action} session.`); }
    finally { setAdminBusy(false); }
  }

  async function restoreArchive(archive: Archive) {
    if (!window.confirm(`Restore archived session ${archive.slot} from ${new Date(archive.createdAt).toLocaleString()}? The target slot must be empty.`)) return;
    setAdminBusy(true); setError('');
    try {
      await api(`/api/portal/admin/archives/${encodeURIComponent(archive.id)}/restore`, 'POST', {});
      await loadAdminData(); setNotice(`Archive restored to session ${archive.slot}.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not restore archive.'); }
    finally { setAdminBusy(false); }
  }

  async function adminSignOut() {
    try { await api('/api/portal/admin/logout', 'POST', {}); } catch { /* clear local view either way */ }
    setAdminAuthed(false); setAdminSessions([]); setArchives([]); setTab('Home');
    if (adminOnly) { setAdminOnly(false); setAccount(null); }
  }

  if (!account && tab === 'Admin') return <main className="admin-entry"><a className="brand" href="#" onClick={event => { event.preventDefault(); setTab('Home'); }}><span className="brand-mark">m</span> moonix<span className="brand-dot">.</span></a><div className="admin-login-card"><span className="admin-lock">⌑</span>{adminAuthed ? <><span className="eyebrow">ADMIN SESSION ACTIVE</span><h2>Open operations console</h2><p>Your administrator session is verified. Credentials stay server-side; you can continue to the console.</p><button className="primary full" onClick={() => { setAdminOnly(true); setAccount({ phone: 'Administrator', settings: defaults }); setSettings(defaults); setTab('Admin'); }}>Open admin console <span>↗</span></button></> : <><span className="eyebrow">RESTRICTED AREA</span><h2>Administrator sign-in</h2><p>Credentials are verified by the server and are never included in this page’s source.</p><form onSubmit={submitAdminLogin} className="form-stack"><label>Admin email<input type="email" autoComplete="username" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} required/></label><label>Owner phone number<input type="tel" autoComplete="tel" value={adminNumber} onChange={event => setAdminNumber(event.target.value)} required/></label><label>Admin password<input type="password" autoComplete="current-password" value={adminPassword} onChange={event => setAdminPassword(event.target.value)} required/></label>{error && <div className="alert error">{error}</div>}<button className="primary full" disabled={adminBusy}>{adminBusy ? 'Verifying…' : 'Sign in securely'} <span>↗</span></button></form><small>Sign-in requires server-side admin environment configuration and is rate-limited.</small></>}<button className="admin-back" onClick={() => { setTab('Home'); setError(''); }}>Back to account sign-in</button></div></main>;

  if (!account) return <main className="auth-shell">
    <div className="auth-left"><a className="brand" href="#"><span className="brand-mark">m</span> moonix<span className="brand-dot">.</span></a><div className="auth-copy"><span className="eyebrow">YOUR BOT, YOUR RULES</span><h1>A little more<br/>moonix in your<br/><em>everyday.</em></h1><p>Connect your WhatsApp and make your bot feel like yours.</p><div className="auth-art"><div className="art-ring ring-one"/><div className="art-ring ring-two"/><div className="art-glow"><Mascot id="sprout" size={135}/></div><span className="spark spark-a">✳</span><span className="spark spark-b">✦</span></div></div><div className="auth-foot">Thoughtfully made for your chats <span>↗</span></div></div>
    <div className="auth-right"><div className="mobile-brand"><span className="brand-mark">m</span> moonix<span className="brand-dot">.</span></div><div className="auth-card"><div className="auth-title"><span className="eyebrow">{authMode === 'register' ? 'GET STARTED' : 'WELCOME BACK'}</span><h2>{authMode === 'register' ? 'Make it yours.' : 'Good to see you.'}</h2><p>{authMode === 'register' ? 'Set up your Moonix portal in a few steps.' : 'Sign in to pick up where you left off.'}</p></div>
      <form onSubmit={submitAuth} className="form-stack">
        <label>WhatsApp number<div className="phone-field"><span className="phone-prefix">+</span><input required type="tel" autoComplete="tel" placeholder="263 77 123 4567" value={phone} onChange={event => setPhone(event.target.value)}/></div></label>
        <label>Password <span className="optional">{authMode === 'register' ? 'optional · generated if blank' : ''}</span><input type="password" autoComplete={authMode === 'register' ? 'new-password' : 'current-password'} placeholder={authMode === 'register' ? 'Leave blank to generate one' : 'Your password'} required={authMode === 'login'} value={password} onChange={event => setPassword(event.target.value)}/></label>
        {authMode === 'register' && <>
          <div className="split-fields"><label>Time zone<input list="timezone-options" value={settings.timezone} onChange={event => updateSetting('timezone', event.target.value)} placeholder="Search IANA time zones"/><datalist id="timezone-options">{zones.map(zone => <option key={zone} value={zone} label={zoneLabel(zone)}/>)}</datalist><span className="field-hint">Zimbabwe: Africa/Harare · CAT</span></label><label>Language<select value={settings.language} onChange={event => updateSetting('language', event.target.value)}>{languages.map(([code, label]) => <option value={code} key={code}>{label}</option>)}</select></label></div>
          <div className="split-fields"><label>Command prefix<input maxLength={3} value={settings.prefix} onChange={event => updateSetting('prefix', event.target.value)} placeholder=". / $ #"/></label><label>Appearance<select value={settings.theme} onChange={event => updateSetting('theme', event.target.value)}><option value="light">Light</option><option value="dark">Dark</option><option value="system">System</option></select></label></div>
          <div className="avatar-select"><span className="field-caption">Choose your mascot</span><div className="avatar-row">{avatars.map(avatar => <button type="button" aria-label={avatar.label} title={avatar.label} className={`avatar-pick ${settings.avatarId === avatar.id ? 'selected' : ''}`} key={avatar.id} onClick={() => updateSetting('avatarId', avatar.id)}><Mascot id={avatar.id} size={42}/></button>)}</div></div>
        </>}
        {error && <div className="alert error" role="alert">{error}</div>}
        <button className="primary full" disabled={loading}>{loading ? <><span className="spinner"/> Please wait…</> : authMode === 'register' ? 'Create my portal' : 'Sign in'}<span>↗</span></button>
      </form>
      <p className="switch-auth">{authMode === 'register' ? 'Already have an account?' : 'New to Moonix?'} <button type="button" onClick={() => { setAuthMode(authMode === 'register' ? 'login' : 'register'); setError(''); }}>{authMode === 'register' ? 'Sign in' : 'Create an account'}</button></p><p className="secure-note">◈ &nbsp;Your account details stay private and secure.</p><p className="admin-entry-link"><button type="button" onClick={() => { setTab('Admin'); setError(''); }}>Administrator console</button></p>
    </div></div>
  </main>;

  const headings: Record<string, [string, string]> = {
    Home: ['Your space, your pace.', 'Everything you need to make your bot feel at home.'],
    Commands: ['Make it do more.', 'Choose the tools your Moonix bot can use.'],
    Databases: ['Your session data.', 'A private, read-only summary of your own session databases.'],
    Settings: ['Set the little things.', 'Fine-tune how Moonix works for you.'],
    Account: ['Your account.', 'Manage your sign-in and account details.'],
    Admin: ['Operations console.', 'Secure administration for bot sessions and recoverable archives.'],
  };

  return <main className={`app-shell ${adminOnly ? 'admin-only' : ''}`}>
    <aside className="sidebar"><a className="brand" href="#" onClick={event => { event.preventDefault(); go('Home'); }}><span className="brand-mark">m</span> moonix<span className="brand-dot">.</span></a><div className="side-label">WORKSPACE</div><nav className="side-nav">{drawerNav.slice(0, 5).map((name, index) => <button key={name} className={tab === name ? 'active' : ''} onClick={() => go(name)}><span className="nav-icon">{['⌂', '⌘', '▤', '⚙', '◉'][index]}</span>{name}{name === 'Commands' && <span className="nav-count">{commands.length}</span>}</button>)}</nav><button className={`side-admin ${tab === 'Admin' ? 'active' : ''}`} onClick={() => go('Admin')}><span className="nav-icon">⌑</span>Admin console</button><div className="sidebar-bottom"><div className="help-card"><span className="help-spark">✳</span><b>Quick start</b><p>Pair WhatsApp, then tune your bot in settings.</p><button onClick={() => go('Home')}>Open dashboard <span>↗</span></button></div><div className="user-mini"><div className="mini-avatar"><Mascot id={settings.avatarId} size={35}/></div><div><b>{account.phone}</b><small>Personal workspace</small></div><button onClick={() => go('Account')} aria-label="Account menu">···</button></div></div></aside>

    {drawerOpen && <><button className="drawer-scrim" aria-label="Close navigation" onClick={() => setDrawerOpen(false)}/><aside className="drawer"><div className="drawer-head"><a className="brand" href="#" onClick={event => { event.preventDefault(); go('Home'); }}><span className="brand-mark">m</span> moonix<span className="brand-dot">.</span></a><button className="icon-btn" onClick={() => setDrawerOpen(false)} aria-label="Close menu">×</button></div><span className="side-label">NAVIGATION</span><nav className="side-nav">{drawerNav.map((name, index) => <button key={name} className={tab === name ? 'active' : ''} onClick={() => go(name)}><span className="nav-icon">{['⌂', '⌘', '▤', '⚙', '◉', '⌑'][index]}</span>{name}</button>)}</nav><div className="drawer-bottom"><button onClick={() => setDark(!dark)}>{dark ? '☼ Switch to light theme' : '☾ Switch to dark theme'}</button><button onClick={adminOnly ? adminSignOut : signOut}>{adminOnly ? 'Sign out of admin console' : 'Sign out of account'}</button></div></aside></>}

    <section className="main-area"><header className="topbar"><div className="top-left"><button className="hamburger" onClick={() => setDrawerOpen(true)} aria-label="Open navigation menu" aria-expanded={drawerOpen}><i/><i/><i/></button><div className="breadcrumb">Portal <span>/</span> <b>{tab}</b></div></div><div className="top-actions"><span className={`status-pill ${connected ? 'is-connected' : ''}`}><i/> {connected ? 'WhatsApp connected' : 'Portal online'}</span><button className="theme-toggle" onClick={() => setDark(!dark)} aria-label="Toggle theme">{dark ? '☼' : '☾'}</button><div className="top-avatar"><Mascot id={settings.avatarId} size={32}/></div></div></header>
      <div className="content"><div className="page-heading"><div><span className="eyebrow">MOONIX PORTAL</span><h1>{headings[tab][0]}</h1><p>{headings[tab][1]}</p></div><div className="heading-date">✳ &nbsp;YOUR MOONIX, YOUR WAY</div></div>
      {error && <div className="alert error page-alert" role="alert">{error}<button onClick={() => setError('')}>×</button></div>}{notice && <div className="alert success page-alert">{notice}<button onClick={() => setNotice('')}>×</button></div>}

      {tab === 'Home' && <>
        <div className="welcome-card"><div className="welcome-copy"><span className="eyebrow">YOUR BOT IS READY WHEN YOU ARE</span><h2>Hey there, <em>{account.phone}</em></h2><p>Connect your WhatsApp and make your Moonix feel like yours.</p><div className="welcome-tags"><span>✳ &nbsp;{languages.find(([code]) => code === settings.language)?.[1] || settings.language}</span><span>⌁ &nbsp;Prefix <b>{settings.prefix}</b></span><span>◷ &nbsp;{zoneLabel(settings.timezone)}</span></div></div><div className="welcome-mascot"><div className="mascot-halo"/><Mascot id={settings.avatarId} size={126}/></div></div>
        {generated && <div className="generated generated-dashboard"><div><b>Your new password</b><p>Save this now. It is only shown once, and it is not stored in the browser.</p><code>{generated}</code></div><button className="secondary" onClick={() => copy(generated)}>Copy password</button></div>}
        <div className="section-title"><div><h3>Connect your WhatsApp</h3><p>Pair your account to start chatting with Moonix.</p></div><span className={`connection-label ${connected ? 'connected' : ''}`}><i/>{connected ? 'Connected' : session?.connection === 'pairing' ? 'Pairing in progress' : 'Waiting to connect'}</span></div>
        <div className="pair-grid"><div className="pair-card"><div className="card-topline"><span className="step-number">01</span><span className="eyebrow">YOUR PAIRING CODE</span></div>{connected ? <><div className="connected-state"><span>✓</span><b>WhatsApp is connected</b><small>{session?.name || account.phone}</small></div><p className="pair-help">Your linked session is active. You can manage its commands and preferences here.</p></> : pairCode ? <><div className="pair-code">{pairCode.split('').join(' ')}</div><p className="pair-help">Keep this code private. Enter it in WhatsApp Linked devices.</p><button className="primary" onClick={() => copy(pairCode)}>Copy pairing code <span>⧉</span></button></> : <><div className="empty-code"><span>⌁</span><b>No active code yet</b></div><p className="pair-help">Create a one-time code to connect your WhatsApp.</p><button className="primary" onClick={pairAgain} disabled={loading}>{loading ? 'Generating…' : 'Generate pairing code'} <span>↗</span></button></>}</div>
          <div className="instructions-card"><div className="card-topline"><span className="step-number muted">02</span><span className="eyebrow">ON YOUR PHONE</span></div><ol><li><span>1</span><div>Open <b>WhatsApp</b> on your phone.</div></li><li><span>2</span><div>Go to <b>Settings → Linked devices.</b></div></li><li><span>3</span><div>Tap <b>Link a device</b>, then choose “Link with phone number”.</div></li><li><span>4</span><div>Enter the pairing code shown here.</div></li></ol><button className="text-button" onClick={() => setNotice('Pairing help: open WhatsApp → Settings → Linked devices → Link a device.')}>Having trouble? Get help <span>↗</span></button></div></div>
        <div className="bottom-stats"><div><span className="stat-icon lime">⌘</span><div><b>{commands.length || '—'}</b><span>available commands</span></div><button onClick={() => go('Commands')}>Explore →</button></div><div><span className="stat-icon lavender">◈</span><div><b>{settings.prefix}</b><span>your command prefix</span></div><button onClick={() => go('Settings')}>Change →</button></div><div><span className="stat-icon peach">◷</span><div><b>{languages.find(([code]) => code === settings.language)?.[1] || settings.language}</b><span>your language</span></div><button onClick={() => go('Settings')}>Change →</button></div></div>
      </>}

      {tab === 'Commands' && <><div className="command-toolbar"><div className="search-box"><span>⌕</span><input placeholder="Search commands or categories…" value={query} onChange={event => setQuery(event.target.value)}/>{query && <button onClick={() => setQuery('')}>×</button>}</div><span className="command-summary">{commands.filter(command => command.enabled).length} of {commands.length} enabled</span></div><div className="commands-panel">{filtered.length === 0 ? <div className="no-results">{commands.length ? 'No commands match your search.' : 'Commands will appear here once available.'}</div> : filtered.map((command, index) => <div className="command-row" key={command.name}><div className="command-glyph">{['✳', '◈', '⌁', '✦'][index % 4]}</div><div className="command-info"><b>{settings.prefix}{command.name}</b><span>{command.category}</span></div><span className={`command-state ${command.enabled ? 'on' : ''}`}>{command.enabled ? 'Enabled' : 'Disabled'}</span><button className={`switch ${command.enabled ? 'on' : ''}`} aria-label={`${command.enabled ? 'Disable' : 'Enable'} ${command.name}`} onClick={() => toggleCommand(command)}><i/></button></div>)}</div><p className="subtle-footnote">Changes apply to your linked session immediately. Core safety commands may remain available.</p></>}

      {tab === 'Databases' && <div className="database-view"><div className="database-banner"><div><span className="eyebrow">PRIVATE SESSION SUMMARY</span><h2>Only your session, never a global dump.</h2><p>This read-only view shows record counts for the WhatsApp session linked to your account. It does not expose message contents or other users’ session data.</p></div><span className="database-shield">▤</span></div>{database ? <><div className="database-summary"><div><span>SESSION</span><b>#{database.slot}</b></div><div><span>CONNECTION</span><b className="db-connection">{database.connection}</b></div><div><span>TOTAL RECORDS</span><b>{database.totalRecords}</b></div></div><div className="database-cards">{database.files.map(file => <article className="db-card" key={file.name}><div className="db-card-icon">▤</div><span className="eyebrow">SESSION DATABASE</span><h3>{file.name}</h3><p>{file.location}</p><div className="db-card-foot"><b>{file.records}</b><span>records</span></div></article>)}</div><p className="subtle-footnote">Database files stay on the bot server. This page cannot view, download, edit, or delete their contents.</p></> : <div className="empty-panel"><div className="empty-illustration">▤</div><h3>No session database yet</h3><p>{dbMessage || 'Pair your WhatsApp account first to initialize its private databases.'}</p><button className="primary" onClick={() => go('Home')}>Go to pairing <span>↗</span></button></div>}</div>}

      {tab === 'Settings' && <div className="settings-layout"><div className="settings-menu"><button className="selected">◈ &nbsp;Preferences</button><button onClick={() => go('Account')}>◉ &nbsp;Account</button><button onClick={() => go('Databases')}>▤ &nbsp;Databases</button></div><div className="settings-panel"><div className="panel-heading"><div><h3>Personal preferences</h3><p>These settings shape your Moonix session.</p></div><span className="saved-badge">● &nbsp;Synced to your account</span></div><div className="setting-row"><div><b>Time zone</b><span>Used by time-aware bot commands and the portal clock.</span></div><div className="timezone-control"><input list="timezone-options-settings" value={settings.timezone} onChange={event => updateSetting('timezone', event.target.value)} placeholder="Search IANA time zones…"/><datalist id="timezone-options-settings">{zones.map(zone => <option key={zone} value={zone} label={zoneLabel(zone)}/>)}</datalist><small>Zimbabwe: Africa/Harare · CAT</small></div></div><div className="setting-row"><div><b>Language</b><span>Choose the language code used by the bot settings.</span></div><select value={settings.language} onChange={event => updateSetting('language', event.target.value)}>{languages.map(([code, label]) => <option value={code} key={code}>{label}</option>)}</select></div><div className="setting-row"><div><b>Command prefix</b><span>Type this before a command, like {settings.prefix}help. Punctuation prefixes are supported.</span></div><input className="prefix-input" maxLength={3} value={settings.prefix} onChange={event => updateSetting('prefix', event.target.value)}/></div><div className="setting-row"><div><b>Appearance</b><span>Choose a look that feels right.</span></div><div className="theme-options"><button className={settings.theme === 'light' ? 'chosen' : ''} onClick={() => updateSetting('theme', 'light')}>☼ Light</button><button className={settings.theme === 'dark' ? 'chosen' : ''} onClick={() => updateSetting('theme', 'dark')}>☾ Dark</button><button className={settings.theme === 'system' ? 'chosen' : ''} onClick={() => updateSetting('theme', 'system')}>◉ System</button></div></div><div className="setting-row avatar-setting"><div><b>Your mascot</b><span>A tiny companion for your portal.</span></div><div className="avatar-row">{avatars.map(avatar => <button type="button" title={avatar.label} aria-label={avatar.label} className={`avatar-pick ${settings.avatarId === avatar.id ? 'selected' : ''}`} key={avatar.id} onClick={() => updateSetting('avatarId', avatar.id)}><Mascot id={avatar.id} size={40}/></button>)}</div></div><div className="panel-actions"><span>Your changes sync to the bot when you save.</span><button className="primary" onClick={saveSettings} disabled={loading}>{loading ? 'Saving…' : 'Save preferences'} <span>↗</span></button></div></div></div>}

      {tab === 'Account' && <div className="account-layout"><div className="account-profile"><div className="profile-avatar"><Mascot id={settings.avatarId} size={78}/></div><span className="eyebrow">YOUR MOONIX ACCOUNT</span><h3>{account.phone}</h3><p>WhatsApp account {account.slot ? `· Session ${account.slot}` : '· Not paired yet'}</p><span className={`account-status ${connected ? 'connected' : ''}`}><i/> {connected ? 'Session connected' : 'Account active'}</span>{generated && <div className="account-generated"><b>Generated password</b><code>{generated}</code><button className="secondary" onClick={() => copy(generated)}>Copy</button></div>}</div><div className="account-form-panel"><div className="panel-heading"><div><h3>Change password</h3><p>Use a strong password you haven’t used elsewhere.</p></div></div><form onSubmit={changePassword} className="password-form"><label>Current password<input type="password" required autoComplete="current-password" value={currentPass} onChange={event => setCurrentPass(event.target.value)}/></label><label>New password<input type="password" required minLength={8} autoComplete="new-password" placeholder="At least 8 characters" value={newPass} onChange={event => setNewPass(event.target.value)}/></label><button className="primary" disabled={loading}>{loading ? 'Updating…' : 'Update password'} <span>↗</span></button></form><div className="danger-zone"><div><b>Sign out</b><span>End your account session on this device.</span></div><button className="signout-button" onClick={signOut} disabled={loading}>Sign out <span>↗</span></button></div></div></div>}

      {tab === 'Admin' && (!adminAuthed ? <div className="admin-login-wrap"><div className="admin-login-card"><span className="admin-lock">⌑</span><span className="eyebrow">RESTRICTED AREA</span><h2>Administrator sign-in</h2><p>Credentials are verified by the server and are never included in this page’s source.</p><form onSubmit={submitAdminLogin} className="form-stack"><label>Admin email<input type="email" autoComplete="username" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} required/></label><label>Owner phone number<input type="tel" autoComplete="tel" value={adminNumber} onChange={event => setAdminNumber(event.target.value)} required/></label><label>Admin password<input type="password" autoComplete="current-password" value={adminPassword} onChange={event => setAdminPassword(event.target.value)} required/></label><button className="primary full" disabled={adminBusy}>{adminBusy ? 'Verifying…' : 'Sign in securely'} <span>↗</span></button></form><small>Sign-in requires server-side admin environment configuration and is rate-limited.</small></div></div> : <div className="admin-panel"><div className="admin-toolbar"><div><span className="eyebrow">SYSTEM MANAGEMENT</span><h2>Sessions & recovery</h2><p>Restart, reset local databases, archive, or restore bot sessions.</p></div><div className="admin-tools"><button className="secondary" onClick={loadAdminData} disabled={adminBusy}>↻ Refresh</button><button className="signout-button" onClick={adminSignOut}>Admin sign out</button></div></div><div className="admin-warning"><b>Careful with destructive actions.</b> Reset clears a session’s chat, group and user databases. Delete archives data and credentials so they can be restored later.</div><div className="admin-section-head"><h3>Live sessions</h3><span>{adminSessions.length} found</span></div>{adminSessions.length ? <div className="admin-sessions">{adminSessions.map(item => <article className="admin-session-card" key={item.slot}><div className="admin-session-top"><div className="session-slot"><span className={`connection-dot ${item.connection === 'open' ? 'online' : ''}`}/><div><b>Session {item.slot}</b><small>{item.name || (item.paired ? 'WhatsApp paired' : 'No linked WhatsApp account')}</small></div></div><span className={`admin-state ${item.connection === 'open' ? 'online' : ''}`}>{item.connection}</span></div><div className="session-meta"><span>{item.paired ? 'Credentials saved' : 'Not paired'}</span><span>{item.lastUpdate ? new Date(item.lastUpdate).toLocaleString() : 'No recent update'}</span></div><div className="admin-action-row"><button onClick={() => adminAction(item.slot, 'restart')} disabled={adminBusy || !item.paired}>↻ Restart</button><button onClick={() => adminAction(item.slot, 'reset')} disabled={adminBusy}>⌫ Reset data</button><button className="danger-action" onClick={() => adminAction(item.slot, 'delete')} disabled={adminBusy}>Archive & delete</button><button onClick={() => adminAction(item.slot, 'restore')} disabled={adminBusy}>Restore latest</button></div></article>)}</div> : <div className="empty-panel admin-empty"><h3>No session slots found</h3><p>Pair a WhatsApp account to create the first session.</p></div>}<div className="admin-section-head archive-head"><div><h3>Recoverable archives</h3><p>Archives are stored privately on the bot server.</p></div><span>{archives.length} saved</span></div>{archives.length ? <div className="archive-list">{archives.map(archive => <div className="archive-row" key={archive.id}><div><b>Session {archive.slot} archive</b><span>{new Date(archive.createdAt).toLocaleString()} · {archive.hasAuth ? 'credentials' : 'no credentials'} · {archive.hasData ? 'database files' : 'no database files'}</span></div><button className="secondary" disabled={adminBusy} onClick={() => restoreArchive(archive)}>Restore archive</button></div>)}</div> : <div className="no-archives">No archived sessions yet. Deleting a session creates a restorable archive.</div>}</div>)}

      <footer className="page-footer"><span>Made with a little extra <b>✳</b> by Moonix</span><span>Private by design · Read-only database summary</span></footer></div>
      {!adminOnly && <nav className="mobile-nav">{primaryNav.map((name, index) => <button key={name} className={tab === name ? 'active' : ''} onClick={() => go(name)}><span>{['⌂', '⌘', '⚙', '◉'][index]}</span>{name}</button>)}</nav>}
    </section>
  </main>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
