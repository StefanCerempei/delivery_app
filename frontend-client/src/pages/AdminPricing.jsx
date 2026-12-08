import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { PageLoader } from '../components/Spinner';

const toForm = (p) => ({
    serviceFee: (p.serviceFeeCents / 100).toFixed(2),
    vehicles: Object.fromEntries(
        Object.entries(p.vehicles).map(([id, v]) => [
            id,
            {
                name: v.name,
                crewLabel: v.crewLabel,
                reservationPerMin: (v.reservationCentsPerMin / 100).toFixed(2),
                perMile: (v.perMileCents / 100).toFixed(2),
                laborPerMin: (v.laborCentsPerMin / 100).toFixed(2)
            }
        ])
    )
});

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const usd = (v) => `$${(Math.round(v * 100) / 100).toFixed(2)}`;
const fmtWhen = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

// Exemplul din preview: Ashland → Boston (81 min de condus garaj ↔ adrese, 28.8 mile, 67 min de lucru → 70 facturate)
const EX = { driveMins: 81, miles: 28.8, laborMins: 70 };

// Câmp în dolari (în afara componentei, ca să nu piardă focusul la tastare)
const Money = ({ value, onChange, name }) => (
    <label className="price-input">
        <span>$</span>
        <input type="number" inputMode="decimal" min="0" step="0.01" name={name} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
);

/** Tarifele aplicației: dispecerul le modifică aici; rezervările noi le folosesc imediat. */
const AdminPricing = () => {
    const [saved, setSaved] = useState(null);
    const [form, setForm] = useState(null);
    const [updated, setUpdated] = useState(null);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState('');
    const [error, setError] = useState('');

    const apply = ({ pricing, updated: u }) => {
        setSaved(pricing);
        setForm(toForm(pricing));
        setUpdated(u);
    };

    useEffect(() => {
        api.adminPricing()
            .then(apply)
            .catch((e) => setError(e.message));
    }, []);

    const dirty = useMemo(() => saved && form && JSON.stringify(toForm(saved)) !== JSON.stringify(form), [saved, form]);

    const setVehicle = (id, key, value) =>
        setForm((f) => ({ ...f, vehicles: { ...f.vehicles, [id]: { ...f.vehicles[id], [key]: value } } }));

    const save = async () => {
        if (!window.confirm('Save the new rates? They apply right away to new bookings. Existing orders keep their price.')) return;
        setBusy(true);
        setError('');
        setMsg('');
        try {
            apply(
                await api.adminSavePricing({
                    serviceFee: form.serviceFee,
                    vehicles: Object.fromEntries(
                        Object.entries(form.vehicles).map(([id, v]) => [id, { reservationPerMin: v.reservationPerMin, perMile: v.perMile, laborPerMin: v.laborPerMin }])
                    )
                })
            );
            setMsg('Rates saved. New bookings use them now.');
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };

    const reset = async () => {
        if (!window.confirm('Go back to the default rates set in the app?')) return;
        setBusy(true);
        setError('');
        setMsg('');
        try {
            apply(await api.adminResetPricing());
            setMsg('Default rates restored.');
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };

    if (!form) return error ? <p className="form-inline-error">{error}</p> : <PageLoader label="Loading rates…" compact />;

    return (
        <>
            <div className="admin-card">
                <h3>Rates</h3>
                <p className="discount-admin-hint">
                    Changes apply immediately to new bookings (website, phone orders and price estimates). Orders already booked keep the price and
                    rates they were booked with. Labor is always billed in 5-minute increments.
                </p>

                <div className="pricing-service">
                    <span className="crm-field-label">Service fee (once per booking)</span>
                    <Money name="serviceFee" value={form.serviceFee} onChange={(v) => setForm((f) => ({ ...f, serviceFee: v }))} />
                </div>

                <div className="admin-table-container pricing-table">
                    <table className="admin-table">
                        <thead>
                            <tr>
                                <th>Vehicle</th>
                                <th>Reservation / driving min</th>
                                <th>Transportation / mile</th>
                                <th>Labor / min</th>
                                <th>Example booking*</th>
                                <th>Example labor*</th>
                            </tr>
                        </thead>
                        <tbody>
                            {Object.entries(form.vehicles).map(([id, v]) => {
                                const booking = EX.driveMins * n(v.reservationPerMin) + n(form.serviceFee) + EX.miles * n(v.perMile);
                                return (
                                    <tr key={id}>
                                        <td className="pricing-vehicle">
                                            <strong>{v.name}</strong>
                                            <small className="record-line-detail">{v.crewLabel}</small>
                                        </td>
                                        <td data-label="Reservation / driving min">
                                            <Money name={`${id}-res`} value={v.reservationPerMin} onChange={(x) => setVehicle(id, 'reservationPerMin', x)} />
                                        </td>
                                        <td data-label="Transportation / mile">
                                            <Money name={`${id}-mile`} value={v.perMile} onChange={(x) => setVehicle(id, 'perMile', x)} />
                                        </td>
                                        <td data-label="Labor / min">
                                            <Money name={`${id}-labor`} value={v.laborPerMin} onChange={(x) => setVehicle(id, 'laborPerMin', x)} />
                                        </td>
                                        <td className="pricing-example" data-label="Example booking*">{usd(booking)}</td>
                                        <td className="pricing-example" data-label="Example labor*">{usd(EX.laborMins * n(v.laborPerMin))}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <small className="job-muted">
                    * Example: Ashland → Boston — {EX.driveMins} min of driving to/from the Dedham base, {EX.miles} mi pickup → destination, labor{' '}
                    {EX.laborMins} min billed.
                </small>

                {error && <p className="form-inline-error">{error}</p>}
                {msg && <p className="driver-msg">{msg}</p>}
                <div className="record-actions-row">
                    <button className="crm-primary-btn" disabled={!dirty || busy} onClick={save}>
                        {busy ? 'Saving…' : 'Save rates'}
                    </button>
                    <button className="crm-ghost-btn" disabled={!dirty || busy} onClick={() => setForm(toForm(saved))}>
                        Undo changes
                    </button>
                    <button className="crm-link-btn" disabled={busy} onClick={reset}>
                        Restore defaults
                    </button>
                </div>
                {updated?.at && (
                    <small className="job-muted">
                        Last changed {fmtWhen(updated.at)}
                        {updated.by ? ` by ${updated.by}` : ''}
                    </small>
                )}
            </div>
        </>
    );
};

export default AdminPricing;
