import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { formatMoney } from '../utils/formatters';
import { PageLoader } from '../components/Spinner';
import { STATUS_LABELS } from './AdminDashboard';
import { TaskList } from './AdminTasks';

const SUGGESTED_TAGS = ['VIP', 'Repeat', 'Commercial', 'Realtor', 'Senior', 'Piano / special items', 'Problem', 'Do not book'];
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }) : '—');
const initials = (name = '') =>
    name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase())
        .join('') || '?';

/** Fișa unui client: date, note interne, etichete, totaluri, comenzi, acțiuni rapide. */
const CustomerProfile = ({ id, onBack, onOpenOrder, onNewOrder, onSaved }) => {
    const [data, setData] = useState(null);
    const [notes, setNotes] = useState('');
    const [tags, setTags] = useState([]);
    const [newTag, setNewTag] = useState('');
    const [msg, setMsg] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        api.adminCrmCustomer(id)
            .then((d) => {
                setData(d);
                setNotes(d.customer.notes);
                setTags(d.customer.tags);
            })
            .catch((e) => setError(e.message));
    }, [id]);

    const save = async (patch, done) => {
        setBusy(true);
        setMsg('');
        setError('');
        try {
            const r = await api.adminCrmUpdate(id, patch);
            setNotes(r.notes);
            setTags(r.tags);
            setMsg(done);
            onSaved?.();
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };
    const toggleTag = (t) => save({ tags: tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t] }, 'Tags updated.');

    if (!data) return error ? <p className="form-inline-error">{error}</p> : <PageLoader label="Loading customer…" compact />;
    const c = data.customer;
    const phoneHref = c.phone ? `tel:${c.phone.replace(/[^\d+]/g, '')}` : null;

    return (
        <div className="crm-profile">
            <button className="crm-link-btn crm-back" onClick={onBack}>
                ← All customers
            </button>

            <div className="admin-card crm-profile-head">
                <span className="cell-avatar big">{initials(c.fullName)}</span>
                <div className="crm-profile-id">
                    <h3>{c.fullName}</h3>
                    <span>
                        {c.email}
                        {c.phone ? ` · ${c.phone}` : ''}
                    </span>
                    <small>Customer since {fmtDate(c.since)}</small>
                    {tags.length > 0 && (
                        <div className="crm-tags">
                            {tags.map((t) => (
                                <span key={t} className={`crm-tag ${/problem|do not/i.test(t) ? 'bad' : /vip/i.test(t) ? 'vip' : ''}`}>
                                    {t}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
                <div className="crm-profile-actions">
                    {phoneHref && (
                        <a className="crm-ghost-btn" href={phoneHref}>
                            📞 Call
                        </a>
                    )}
                    <a className="crm-ghost-btn" href={`mailto:${c.email}`}>
                        ✉️ Email
                    </a>
                    <button className="crm-primary-btn" onClick={() => onNewOrder({ id: c.id, fullName: c.fullName, email: c.email, phone: c.phone })}>
                        + New order
                    </button>
                </div>
            </div>

            <div className="kpi-row crm-kpis">
                <div className="kpi-card">
                    <span className="kpi-label">Orders</span>
                    <span className="kpi-value">{data.totals.orders}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Completed</span>
                    <span className="kpi-value">{data.totals.completed}</span>
                </div>
                <div className="kpi-card">
                    <span className="kpi-label">Paid at booking</span>
                    <span className="kpi-value">{formatMoney(data.totals.booking)}</span>
                </div>
                <div className="kpi-card accent">
                    <span className="kpi-label">Total spent</span>
                    <span className="kpi-value">{formatMoney(data.totals.total)}</span>
                </div>
            </div>

            <div className="record-grid">
                <div className="admin-card">
                    <h3>Internal notes</h3>
                    <textarea
                        className="crm-textarea"
                        name="crmNotes"
                        rows={5}
                        maxLength={5000}
                        placeholder="e.g. prefers morning windows, has a piano, wants an invoice for the company… Never shown to the customer."
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                    />
                    <div className="record-actions-row">
                        <button className="crm-primary-btn" disabled={busy || notes === c.notes} onClick={() => save({ notes }, 'Notes saved.')}>
                            Save notes
                        </button>
                    </div>

                    <h3 className="crm-subhead">Tags</h3>
                    <div className="crm-tags editable">
                        {[...new Set([...SUGGESTED_TAGS, ...tags])].map((t) => (
                            <button key={t} type="button" className={`crm-tag-btn ${tags.includes(t) ? 'on' : ''}`} disabled={busy} onClick={() => toggleTag(t)}>
                                {tags.includes(t) ? '✓ ' : '+ '}
                                {t}
                            </button>
                        ))}
                    </div>
                    <form
                        className="crm-tag-add"
                        onSubmit={(e) => {
                            e.preventDefault();
                            if (newTag.trim()) save({ tags: [...tags, newTag.trim()] }, 'Tag added.').then(() => setNewTag(''));
                        }}
                    >
                        <input className="crm-select" name="newTag" placeholder="Custom tag…" maxLength={30} value={newTag} onChange={(e) => setNewTag(e.target.value)} />
                        <button className="crm-ghost-btn" disabled={busy || !newTag.trim()}>
                            Add
                        </button>
                    </form>
                    {msg && <p className="driver-msg">{msg}</p>}
                    {error && <p className="form-inline-error">{error}</p>}

                    {data.addresses.length > 0 && (
                        <>
                            <h3 className="crm-subhead">Addresses used</h3>
                            <ul className="crm-addresses">
                                {data.addresses.map((a) => (
                                    <li key={a}>{a}</li>
                                ))}
                            </ul>
                        </>
                    )}
                </div>

                <div className="admin-card">
                    <h3>Reminders</h3>
                    <TaskList filter={{ customer: c.id }} onOpenOrder={onOpenOrder} emptyText="No reminders for this customer." />
                    <h3 className="crm-subhead">Orders</h3>
                    {data.orders.length === 0 ? (
                        <p className="job-muted">No orders yet.</p>
                    ) : (
                        <ul className="crm-orders">
                            {data.orders.map((o) => (
                                <li key={o.id}>
                                    <button type="button" onClick={() => onOpenOrder(o.id)}>
                                        <div>
                                            <strong>{o.id}</strong>
                                            <span>
                                                {o.scheduleText} · {o.vehicle?.name}
                                            </span>
                                            <small>
                                                {o.pickup?.address} → {o.dropoff?.address}
                                            </small>
                                        </div>
                                        <div className="crm-order-right">
                                            <span className={`status-badge ${o.status}`}>{STATUS_LABELS[o.status] || o.status}</span>
                                            <strong>{formatMoney(o.totalAmount)}</strong>
                                        </div>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>
        </div>
    );
};

/** Lista clienților (căutare, filtru pe etichete) → fișa clientului. */
const AdminCustomers = ({ search = '', onOpenOrder, onNewOrder, initialOpenId = null }) => {
    const [list, setList] = useState(null);
    const [tags, setTags] = useState([]);
    const [tag, setTag] = useState('');
    const [openId, setOpenId] = useState(initialOpenId);
    const [error, setError] = useState('');
    const [reload, setReload] = useState(0);

    useEffect(() => {
        let alive = true;
        const t = setTimeout(() => {
            api.adminCrmCustomers(search, tag)
                .then((d) => {
                    if (!alive) return;
                    setList(d.customers);
                    setTags(d.tags);
                })
                .catch((e) => alive && setError(e.message));
        }, 200);
        return () => {
            alive = false;
            clearTimeout(t);
        };
    }, [search, tag, reload]);

    // Exportă lista afișată (cu filtrul de căutare / etichetă aplicat)
    const exportCsv = () => {
        const cols = ['Name', 'Email', 'Phone', 'Tags', 'Orders', 'Paid orders', 'Total spent ($)', 'Last move', 'Customer since'];
        const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const day = (iso) => (iso ? iso.slice(0, 10) : '');
        const lines = [cols.join(',')];
        for (const c of list || []) {
            lines.push(
                [c.fullName, c.email, c.phone, (c.tags || []).join('; '), c.orders, c.paidOrders, c.totalSpent.toFixed(2), day(c.lastMove), day(c.since)]
                    .map(cell)
                    .join(',')
            );
        }
        const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `reloq-customers-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    if (openId) {
        return (
            <CustomerProfile
                id={openId}
                onBack={() => setOpenId(null)}
                onOpenOrder={onOpenOrder}
                onNewOrder={onNewOrder}
                onSaved={() => setReload((n) => n + 1)}
            />
        );
    }

    return (
        <>
            {tags.length > 0 && (
                <div className="filter-chips crm-tag-filter">
                    <button className={`filter-chip ${!tag ? 'active' : ''}`} onClick={() => setTag('')}>
                        All
                    </button>
                    {tags.map((t) => (
                        <button key={t} className={`filter-chip ${tag === t ? 'active' : ''}`} onClick={() => setTag(t)}>
                            {t}
                        </button>
                    ))}
                </div>
            )}
            <div className="crm-toolbar-row">
                <span className="job-muted">{list ? `${list.length} customer${list.length === 1 ? '' : 's'}` : ''}</span>
                <button className="crm-export" onClick={exportCsv} disabled={!list?.length}>
                    ↓ Export CSV
                </button>
            </div>
            {error && <p className="form-inline-error">{error}</p>}
            <div className="admin-table-container">
                <table className="admin-table">
                    <thead>
                        <tr>
                            <th>Customer</th>
                            <th>Contact</th>
                            <th>Orders</th>
                            <th>Total spent</th>
                            <th>Last move</th>
                        </tr>
                    </thead>
                    <tbody>
                        {!list ? (
                            <tr>
                                <td colSpan="5">
                                    <PageLoader label="Loading customers…" compact />
                                </td>
                            </tr>
                        ) : list.length === 0 ? (
                            <tr>
                                <td colSpan="5" className="empty-state">
                                    No customers found.
                                </td>
                            </tr>
                        ) : (
                            list.map((c) => (
                                <tr key={c.id} className="clickable-row" onClick={() => setOpenId(c.id)}>
                                    <td>
                                        <div className="cell-user">
                                            <span className="cell-avatar">{initials(c.fullName)}</span>
                                            <div>
                                                <strong>{c.fullName}</strong>
                                                {c.tags.length > 0 && (
                                                    <div className="crm-tags small">
                                                        {c.tags.slice(0, 3).map((t) => (
                                                            <span key={t} className={`crm-tag ${/problem|do not/i.test(t) ? 'bad' : /vip/i.test(t) ? 'vip' : ''}`}>
                                                                {t}
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </td>
                                    <td>
                                        <div className="client-info">
                                            <span>{c.email}</span>
                                            <small>{c.phone || ''}</small>
                                        </div>
                                    </td>
                                    <td>{c.orders}</td>
                                    <td>
                                        <strong>{formatMoney(c.totalSpent)}</strong>
                                    </td>
                                    <td>{fmtDate(c.lastMove)}</td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>
        </>
    );
};

export default AdminCustomers;
