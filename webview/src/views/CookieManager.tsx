import React from 'react';
import { CookieRecord } from '../../../src/shared/types';
import { postToHost, subscribeHostMessages } from '../vscodeApi';

export const CookieManager: React.FC = () => {
  const [cookies, setCookies] = React.useState<CookieRecord[]>([]);
  const [filter, setFilter] = React.useState('');
  const [domain, setDomain] = React.useState('localhost');
  const [name, setName] = React.useState('');
  const [value, setValue] = React.useState('');
  const [cookiePath, setCookiePath] = React.useState('/');
  const [secure, setSecure] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);

  React.useEffect(() => {
    const unsub = subscribeHostMessages((msg) => {
      if (msg.type === 'initCookies') {
        setCookies(msg.cookies);
      } else if (msg.type === 'toast') {
        setToast(msg.message);
        window.setTimeout(() => setToast(null), 2500);
      }
    });
    postToHost({ type: 'ready' });
    return unsub;
  }, []);

  const handleAdd = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!domain.trim() || !name.trim()) return;
    const next: CookieRecord[] = [
      ...cookies,
      {
        id: `ck-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        domain: domain.trim().toLowerCase(),
        name: name.trim(),
        value,
        path: cookiePath.trim() || '/',
        secure,
        hostOnly: true,
      },
    ];
    setCookies(next);
    postToHost({ type: 'saveCookies', cookies: next });
    setName('');
    setValue('');
  };

  const handleDelete = (id: string): void => {
    const next = cookies.filter((c) => c.id !== id);
    setCookies(next);
    postToHost({ type: 'saveCookies', cookies: next });
  };

  const filtered = cookies.filter((c) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return c.domain.toLowerCase().includes(q) || c.name.toLowerCase().includes(q);
  });

  return (
    <div className="lp-app">
      <div className="lp-topbar">
        <strong>Local Cookie Jar ({cookies.length})</strong>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by domain or name..."
            style={{ width: 220 }}
          />
          <button
            type="button"
            className="danger"
            disabled={cookies.length === 0}
            onClick={() => postToHost({ type: 'clearCookies' })}
          >
            Clear All
          </button>
        </div>
      </div>

      <div className="lp-tab-panel">
        <form
          onSubmit={handleAdd}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            padding: 10,
            borderRadius: 4,
            background: 'var(--lp-bg-elevated)',
            border: '1px solid var(--lp-border)',
          }}
        >
          <input
            type="text"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="Domain (e.g. localhost)"
            style={{ width: 160 }}
            required
          />
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Cookie name"
            style={{ width: 140 }}
            required
          />
          <input
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Value"
            style={{ flex: 1, minWidth: 140 }}
          />
          <input
            type="text"
            value={cookiePath}
            onChange={(e) => setCookiePath(e.target.value)}
            placeholder="Path"
            style={{ width: 80 }}
          />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={secure}
              onChange={(e) => setSecure(e.target.checked)}
            />
            Secure
          </label>
          <button type="submit" className="primary">
            Add Cookie
          </button>
        </form>

        {filtered.length === 0 ? (
          <div className="lp-empty">No local cookies stored yet.</div>
        ) : (
          <table className="lp-kv-table">
            <thead>
              <tr>
                <th style={{ width: '20%' }}>Domain</th>
                <th style={{ width: '18%' }}>Name</th>
                <th>Value</th>
                <th style={{ width: '12%' }}>Path</th>
                <th style={{ width: '14%' }}>Flags</th>
                <th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.id}>
                  <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 12 }}>{c.domain}</td>
                  <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 12, fontWeight: 600 }}>
                    {c.name}
                  </td>
                  <td style={{ fontFamily: 'var(--lp-mono)', fontSize: 12, wordBreak: 'break-all' }}>
                    {c.value}
                  </td>
                  <td style={{ fontSize: 12 }}>{c.path}</td>
                  <td style={{ fontSize: 11, color: 'var(--lp-fg-muted)' }}>
                    {[c.secure ? 'Secure' : null, c.httpOnly ? 'HttpOnly' : null]
                      .filter(Boolean)
                      .join(', ') || '—'}
                  </td>
                  <td>
                    <button type="button" className="ghost" onClick={() => handleDelete(c.id)}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {toast && <div className="lp-toast">{toast}</div>}
    </div>
  );
};
