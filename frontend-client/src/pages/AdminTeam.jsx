import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { PageLoader } from '../components/Spinner';

const ROLE_LABEL = { owner: 'Owner', developer: 'Developer', dispatcher: 'Dispatcher', disabled: 'Disabled' };

/** Echipa dispeceratului: proprietarul adaugă dispeceri, le schimbă rolul sau îi dezactivează. */
const AdminTeam = () => {
    const { user, refresh } = useAuth();
    const [editing, setEditing] = useState(null); // { id, name }
    const [team, setTeam] = useState(null);
    const [form, setForm] = useState({ fullName: '', email: '', password: '', staffRole: 'dispatcher' });
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        api.adminTeam()
            .then(({ team }) => setTeam(team))
            .catch((e) => setError(e.message));
    }, []);

    const run = async (fn, done) => {
        setBusy(true);
        setError('');
        setMsg('');
        try {
            const { team } = await fn();
            setTeam(team);
            setMsg(done);
            return true;
        } catch (e) {
            setError(e.message);
            return false;
        } finally {
            setBusy(false);
        }
    };

    const add = async (e) => {
        e.preventDefault();
        const ok = await run(() => api.adminAddTeam(form), `${form.fullName} can now log in to dispatch with ${form.email}.`);
        if (ok) setForm({ fullName: '', email: '', password: '', staffRole: 'dispatcher' });
    };

    const saveName = async (m) => {
        const name = editing.name.trim();
        if (name === m.fullName) return setEditing(null);
        const ok = await run(() => api.adminUpdateTeam(m.id, { fullName: name }), `Name changed to ${name}.`);
        if (ok) {
            setEditing(null);
            if (m.id === user?.id) refresh();
        }
    };

    const resetPassword = async (m) => {
        const password = window.prompt(`New password for ${m.fullName} (at least 10 characters):`);
        if (password) await run(() => api.adminUpdateTeam(m.id, { password }), `Password changed for ${m.fullName}. They need to log in again.`);
    };

    return (
        <>
            <form className="admin-card driver-form" onSubmit={add}>
                <h3>Add a team member</h3>
                <p className="discount-admin-hint">
                    <strong>Owner</strong>: everything. <strong>Developer</strong>: everything (for whoever maintains the app). <strong>Dispatcher</strong>: orders, schedule, drivers, customers, leads and tasks — no pricing,
                    revenue, refunds, discount codes or team settings. Every change in an order is saved with the person’s name.
                </p>
                <div className="driver-form-grid">
                    <label className="crm-field">
                        <span>Full name</span>
                        <input name="teamName" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
                    </label>
                    <label className="crm-field">
                        <span>Email (login)</span>
                        <input name="teamEmail" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
                    </label>
                    <label className="crm-field">
                        <span>Password (min. 10 characters)</span>
                        <input name="teamPassword" type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
                    </label>
                    <label className="crm-field">
                        <span>Role</span>
                        <select className="crm-select" name="teamRole" value={form.staffRole} onChange={(e) => setForm({ ...form, staffRole: e.target.value })}>
                            <option value="dispatcher">Dispatcher</option>
                            <option value="owner">Owner</option>
                            <option value="developer">Developer</option>
                        </select>
                    </label>
                </div>
                {error && <p className="form-inline-error">{error}</p>}
                {msg && <p className="driver-msg">{msg}</p>}
                <div className="driver-form-actions">
                    <button type="submit" className="crm-primary-btn" disabled={busy}>
                        {busy ? 'Saving…' : 'Add member'}
                    </button>
                </div>
            </form>

            {!team ? (
                <PageLoader label="Loading team…" compact />
            ) : (
                <div className="admin-table-container">
                    <table className="admin-table">
                        <thead>
                            <tr>
                                <th>Name</th>
                                <th>Email</th>
                                <th>Role</th>
                                <th />
                            </tr>
                        </thead>
                        <tbody>
                            {team.map((m) => (
                                <tr key={m.id} className={m.staffRole === 'disabled' ? 'row-muted' : ''}>
                                    <td>
                                        {editing?.id === m.id ? (
                                            <form
                                                className="team-name-edit"
                                                onSubmit={(e) => {
                                                    e.preventDefault();
                                                    saveName(m);
                                                }}
                                            >
                                                <input
                                                    className="crm-select"
                                                    name={`name-${m.id}`}
                                                    autoFocus
                                                    maxLength={120}
                                                    value={editing.name}
                                                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                                                    onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                                                />
                                                <button className="crm-primary-btn" disabled={busy || editing.name.trim().length < 2}>
                                                    Save
                                                </button>
                                                <button type="button" className="crm-link-btn" onClick={() => setEditing(null)}>
                                                    Cancel
                                                </button>
                                            </form>
                                        ) : (
                                            <>
                                                <strong>{m.fullName}</strong>
                                                <button
                                                    type="button"
                                                    className="crm-link-btn team-rename"
                                                    disabled={busy}
                                                    onClick={() => setEditing({ id: m.id, name: m.fullName })}
                                                >
                                                    Edit name
                                                </button>
                                                {m.id === user?.id && <small className="record-line-detail">You</small>}
                                            </>
                                        )}
                                    </td>
                                    <td>{m.email}</td>
                                    <td>
                                        <select
                                            className="crm-select"
                                            name={`role-${m.id}`}
                                            value={m.staffRole}
                                            disabled={busy || (m.id === user?.id && m.staffRole === 'dispatcher')}
                                            onChange={(e) => run(() => api.adminUpdateTeam(m.id, { staffRole: e.target.value }), 'Role updated.')}
                                        >
                                            <option value="owner">{ROLE_LABEL.owner}</option>
                                            <option value="developer">{ROLE_LABEL.developer}</option>
                                            {m.id !== user?.id && <option value="dispatcher">{ROLE_LABEL.dispatcher}</option>}
                                            {m.id !== user?.id && <option value="disabled">{ROLE_LABEL.disabled} (no access)</option>}
                                        </select>
                                    </td>
                                    <td>
                                        <button className="crm-ghost-btn" disabled={busy} onClick={() => resetPassword(m)}>
                                            Set password
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </>
    );
};

export default AdminTeam;
