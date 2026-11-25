import { useEffect } from 'react';
import { api } from './api';
import { dismissToast, setState, useStore } from './store';
import { Home } from './Home';
import { Editor } from './Editor';
import { Icon } from './icons';

export function App() {
  const view = useStore((s) => s.view);
  const online = useStore((s) => s.backendOnline);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const check = async () => {
      try {
        await api.health();
        if (alive) setState({ backendOnline: true });
        timer = setTimeout(check, 30000);
      } catch {
        if (alive) setState({ backendOnline: false });
        timer = setTimeout(check, 4000);
      }
    };
    void check();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  return (
    <div className="app">
      {online === false && (
        <div className="offline-banner">
          <Icon name="x" size={14} /> The Step Teacher backend is not reachable. Start it from the <code>backend</code> folder with{' '}
          <code>uvicorn app.main:app --port 8765</code>. Your edits are kept locally and saved when it is back.
        </div>
      )}
      {view === 'home' ? <Home /> : <Editor />}
      <Toasts />
    </div>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} onClick={() => dismissToast(t.id)}>
          <Icon name={t.kind === 'error' ? 'x' : t.kind === 'success' ? 'check' : 'help'} size={14} />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
