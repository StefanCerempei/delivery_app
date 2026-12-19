import { Component } from 'react';

const RELOAD_KEY = 'reloq-reloaded-at';

/**
 * După un deploy, un tab deschis mai demult (sau aplicația Dispatch de pe ecranul telefonului) cere fișierele
 * paginilor vechi, care nu mai există → pagină albă. Reîncărcăm o dată pagina ca să ia versiunea nouă
 * (cel mult o dată la 30 de secunde, ca să nu intrăm într-o buclă).
 */
export function reloadForNewVersion() {
    try {
        const last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0;
        if (Date.now() - last < 30000) return false;
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    } catch {
        // fără sessionStorage: reîncărcăm oricum o dată
    }
    window.location.reload();
    return true;
}

const isChunkError = (e) => /dynamically imported module|Importing a module script failed|Failed to fetch|error loading dynamically|Loading chunk|ChunkLoadError/i.test(String(e?.message || e));

/** lazy() care, dacă fișierul paginii lipsește (deploy nou), reîncarcă pagina în loc să o lase albă. */
export const retryImport = (load) => () =>
    load().catch((e) => {
        if (isChunkError(e) && reloadForNewVersion()) return new Promise(() => {});
        throw e;
    });

/** În loc de pagină albă: un mesaj cu buton de reîncărcare. */
export default class AppErrorBoundary extends Component {
    state = { error: null };

    static getDerivedStateFromError(error) {
        return { error };
    }

    componentDidCatch(error) {
        if (isChunkError(error)) reloadForNewVersion();
        console.error(error);
    }

    render() {
        if (!this.state.error) return this.props.children;
        return (
            <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#0b0f17', color: '#e5e7eb', fontFamily: 'system-ui, sans-serif', textAlign: 'center' }}>
                <div>
                    <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Something went wrong</h1>
                    <p style={{ margin: '0 0 18px', color: '#9ca3af' }}>A new version of RELOQ may be available. Reload the page to continue.</p>
                    <button
                        type="button"
                        onClick={() => window.location.reload()}
                        style={{ padding: '12px 22px', border: 'none', borderRadius: 12, background: '#e4362c', color: '#fff', fontSize: 16, fontWeight: 700, cursor: 'pointer' }}
                    >
                        Reload
                    </button>
                </div>
            </div>
        );
    }
}
