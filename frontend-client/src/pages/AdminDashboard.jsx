import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatPrice } from '../utils/formatters';
import { api } from '../api/client';
import Logo from '../components/Logo';
import AdminDrivers from './AdminDrivers';
import AdminSchedule from './AdminSchedule';
import AdminRevenue from './AdminRevenue';
import AdminDiscounts from './AdminDiscounts';
import AdminPricing from './AdminPricing';
import AdminTeam from './AdminTeam';
import AdminCustomers from './AdminCustomers';
import AdminLeads from './AdminLeads';
import AdminTasks, { TaskList } from './AdminTasks';
import AdminOrderCreate from './AdminOrderCreate';
import InstallApp from '../components/InstallApp';
import { useAuth, initials } from '../context/AuthContext';
import './DriverJob.css';
import './Admin.css';
import { PageLoader } from '../components/Spinner';

export const STATUS_LABELS = {
    pending_payment: 'New',
    paid: 'Paid • to confirm',
    confirmed: 'Confirmed',
    en_route: 'En route',
    completed: 'Completed',
    cancelled: 'Cancelled'
};

// „paid” = transportul plătit online, așteaptă confirmarea dispecerului.
const STATUS_ORDER = ['pending_payment', 'paid', 'confirmed', 'en_route', 'completed', 'cancelled'];
// Comenzile care contează ca venit confirmat (nu cele neplătite sau anulate).
const REVENUE_STATUSES = ['confirmed', 'paid', 'en_route', 'completed'];

const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
const fmtDateTime = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' });

const StatusBadge = ({ status }) => (
    <span className={`status-badge ${status}`}>{STATUS_LABELS[status] || status}</span>
);

/** „Special Item Moving”: eticheta din dispecerat până se plătește prețul fix. */
export function specialBadgeText(order) {
    if (!order?.special || order.status !== 'pending_payment') return null;
    return order.special.quoted ? 'SPECIAL · AWAITING PAYMENT' : 'SPECIAL · QUOTE NEEDED';
}
export const SpecialBadge = ({ order }) => {
    const text = specialBadgeText(order);
    if (!text) {
        const sp = order?.special;
        if (!sp) return null;
        // Confirmată, dar prețul fix încă neîncasat (cash în ziua mutării / după job)
        const due = !sp.paid && order.status !== 'cancelled' ? { cash: 'SPECIAL · CASH DUE', after: 'SPECIAL · PAY AFTER JOB' }[sp.payment] : null;
        return <span className={`special-badge-admin ${due ? 'quoted' : 'done'}`}>{due || 'SPECIAL'}</span>;
    }
    return <span className={`special-badge-admin ${order.special.quoted ? 'quoted' : ''}`}>{text}</span>;
};

const AdminDashboard = () => {
    const [orders, setOrders] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [drivers, setDrivers] = useState([]);
    // Crește la fiecare reîncărcare, ca și calendarul să se reîmprospăteze
    const [refreshKey, setRefreshKey] = useState(0);
    // Secțiunea deschisă: din ?view= (butoanele din pagina comenzii) sau ultima vizitată în tab-ul curent
    const [view, setView] = useState(() => {
        const fromUrl = new URLSearchParams(window.location.search).get('view');
        let last = null;
        try {
            last = sessionStorage.getItem('reloq_admin_view');
        } catch {
            /* fără stocare */
        }
        return fromUrl || last || 'overview';
    }); // overview | orders | drivers | customers
    const [newOrderCustomer, setNewOrderCustomer] = useState(null); // comandă nouă din fișa clientului
    const [openCustomerId, setOpenCustomerId] = useState(null); // fișa deschisă din Leads
    const [statusFilter, setStatusFilter] = useState('all');
    const [search, setSearch] = useState('');
    // Meniul pe tot ecranul (telefon): se deschide cu butonul hamburger, se închide cu X
    const [menuOpen, setMenuOpen] = useState(false);
    const navigate = useNavigate();
    const { user, logoutUser } = useAuth();

    const load = useCallback(async () => {
        setError('');
        try {
            const [{ orders }, { drivers }] = await Promise.all([api.adminOrders(), api.adminDrivers()]);
            setOrders(orders);
            setDrivers(drivers);
            setRefreshKey((k) => k + 1);
        } catch (err) {
            if (err.status === 401 || err.status === 403) return navigate('/admin/login', { replace: true });
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }, [navigate]);

    useEffect(() => {
        load();
        const timer = setInterval(load, 30000);
        return () => clearInterval(timer);
    }, [load]);

    // Cu meniul deschis: pagina de dedesubt nu se derulează, iar Escape îl închide
    useEffect(() => {
        if (!menuOpen) return undefined;
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const onKey = (e) => e.key === 'Escape' && setMenuOpen(false);
        window.addEventListener('keydown', onKey);
        return () => {
            document.body.style.overflow = prevOverflow;
            window.removeEventListener('keydown', onKey);
        };
    }, [menuOpen]);

    const selectView = (id) => {
        if (id !== 'new_order') setNewOrderCustomer(null);
        setOpenCustomerId(null);
        setView(id);
        setMenuOpen(false);
        window.scrollTo(0, 0);
    };

    const handleLogout = async () => {
        await logoutUser().catch(() => {});
        navigate('/admin/login');
    };

    const counts = useMemo(() => {
        const c = { all: orders.length };
        for (const s of STATUS_ORDER) c[s] = 0;
        for (const o of orders) c[o.status] = (c[o.status] || 0) + 1;
        return c;
    }, [orders]);

    const revenue = useMemo(
        () => orders.filter((o) => REVENUE_STATUSES.includes(o.status)).reduce((sum, o) => sum + (o.totalAmount || 0), 0),
        [orders]
    );

    const matchesSearch = useCallback(
        (o) => {
            const q = search.trim().toLowerCase();
            if (!q) return true;
            return [
                o.id,
                o.customer?.fullName,
                o.customer?.email,
                o.customer?.phone,
                o.pickup?.address,
                o.dropoff?.address,
                o.vehicle?.name,
                o.driver?.fullName
            ]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(q));
        },
        [search]
    );

    const filteredOrders = useMemo(
        () => orders.filter((o) => (statusFilter === 'all' || o.status === statusFilter) && matchesSearch(o)),
        [orders, statusFilter, matchesSearch]
    );

    // Clienți derivați din comenzi (grupați pe email).

    const openOrder = (id) => navigate(`/admin/order/${id}`);

    const exportCsv = () => {
        const cols = ['Order', 'Status', 'Customer', 'Email', 'Phone', 'Vehicle', 'Driver', 'Pickup', 'Drop-off', 'Schedule', 'Distance (mi)', 'Total', 'Created'];
        const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [cols.join(',')];
        for (const o of filteredOrders) {
            lines.push([
                o.id, STATUS_LABELS[o.status] || o.status, o.customer?.fullName, o.customer?.email, o.customer?.phone,
                o.vehicle?.name, o.driver?.fullName, o.pickup?.address, o.dropoff?.address, o.scheduleText, o.routeInfo?.distanceMiles,
                o.totalAmount, new Date(o.createdAt).toISOString()
            ].map(cell).join(','));
        }
        const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `reloq-orders-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    // Dispecerii nu văd tarifele, veniturile, codurile de discount și echipa (doar proprietarul)
    const isOwner = user?.staffRole !== 'dispatcher'; // owner sau developer
    const NAV = [
        { id: 'overview', label: 'Overview', icon: '▚', owner: true },
        { id: 'new_order', label: 'New order', icon: '+' },
        { id: 'tasks', label: 'Tasks', icon: '✓' },
        { id: 'schedule', label: 'Schedule', icon: '▦' },
        { id: 'orders', label: 'Orders', icon: '☰' },
        { id: 'drivers', label: 'Drivers', icon: '⛟' },
        { id: 'revenue', label: 'Revenue', icon: '$', owner: true },
        { id: 'pricing', label: 'Pricing', icon: '¤', owner: true },
        { id: 'discounts', label: 'Discounts', icon: '%', owner: true },
        { id: 'customers', label: 'Customers', icon: '◎', owner: true },
        { id: 'leads', label: 'Leads', icon: '↺' },
        { id: 'team', label: 'Team', icon: '☺', owner: true }
    ].filter((n) => isOwner || !n.owner);

    useEffect(() => {
        try {
            sessionStorage.setItem('reloq_admin_view', view);
        } catch {
            /* fără stocare */
        }
        if (new URLSearchParams(window.location.search).get('view')) window.history.replaceState(null, '', window.location.pathname);
    }, [view]);

    // Dispecerul pornește din Schedule (nu are Overview / Customers)
    useEffect(() => {
        if (!NAV.some((n) => n.id === view)) setView('schedule');
    }, [isOwner, view]); // eslint-disable-line react-hooks/exhaustive-deps

    const KPIS = [
        { label: 'Total orders', value: counts.all, tone: '' },
        { label: 'To confirm', value: (counts.pending_payment || 0) + (counts.paid || 0), tone: 'pending_payment' },
        { label: 'Active jobs', value: (counts.confirmed || 0) + (counts.en_route || 0), tone: 'en_route' },
        { label: 'Completed', value: counts.completed, tone: 'completed' },
        ...(isOwner ? [{ label: 'Booked revenue', value: formatPrice(revenue), tone: 'accent' }] : [])
    ];

    return (
        <div className="crm-shell">
            <aside className="crm-sidebar">
                <div className="crm-brand">
                    <Logo height={24} />
                    <span className="crm-brand-tag">Dispatch</span>
                </div>

                {/* Doar pe telefon: deschide meniul pe tot ecranul */}
                <button
                    type="button"
                    className="crm-burger"
                    aria-label="Open menu"
                    aria-expanded={menuOpen}
                    aria-controls="crm-menu"
                    onClick={() => setMenuOpen(true)}
                >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                </button>

                <div id="crm-menu" className={`crm-menu ${menuOpen ? 'open' : ''}`} aria-label="Menu">
                    <div className="crm-menu-head">
                        <div className="crm-brand">
                            <Logo height={24} />
                            <span className="crm-brand-tag">Dispatch</span>
                        </div>
                        <button type="button" className="crm-burger" aria-label="Close menu" onClick={() => setMenuOpen(false)}>
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                            </svg>
                        </button>
                    </div>

                    <nav className="crm-nav">
                        {NAV.map((item) => (
                            <button
                                key={item.id}
                                className={`crm-nav-item ${view === item.id ? 'active' : ''}`}
                                onClick={() => selectView(item.id)}
                            >
                                <span className="crm-nav-icon" aria-hidden="true">{item.icon}</span>
                                {item.label}
                                {item.id === 'orders' && counts.pending_payment + counts.paid > 0 && (
                                    <span className="crm-nav-badge">{counts.pending_payment + counts.paid}</span>
                                )}
                            </button>
                        ))}
                    </nav>

                    <div className="crm-sidebar-foot">
                        <div className="crm-user">
                            <span className="crm-user-avatar">{initials(user?.fullName || 'Dispatch')}</span>
                            <div className="crm-user-meta">
                                <strong>{user?.fullName || 'Dispatcher'}</strong>
                                <small>{user?.email}</small>
                            </div>
                        </div>
                        <button onClick={handleLogout} className="crm-logout">Log out</button>
                    </div>
                </div>
            </aside>

            <main className="crm-main">
                <header className="crm-topbar">
                    <h1>{NAV.find((n) => n.id === view)?.label}</h1>
                    <div className="crm-topbar-right">
                        {view !== 'new_order' && (
                            <button className="crm-primary-btn crm-new-order" onClick={() => selectView('new_order')}>
                                + New order
                            </button>
                        )}
                        <div className="crm-search">
                            <span aria-hidden="true">⌕</span>
                            <input
                                type="search"
                                name="orderSearch"
                                placeholder="Search orders, customers, drivers…"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                            />
                        </div>
                        <button className="crm-refresh" onClick={load} title="Refresh" aria-label="Refresh">⟳</button>
                    </div>
                </header>

                <div className="crm-body">
                    {/* „Add RELOQ Dispatch to your phone” (nu apare dacă e deja instalată sau ascunsă) */}
                    <div className="crm-install">
                        <InstallApp app="admin" />
                    </div>
                    {error && <p className="form-inline-error">{error}</p>}

                    {/* ---------- OVERVIEW ---------- */}
                    {view === 'overview' && isOwner && (
                        <>
                            <div className="kpi-row">
                                {KPIS.map((k) => (
                                    <div key={k.label} className={`kpi-card ${k.tone}`}>
                                        <span className="kpi-label">{k.label}</span>
                                        <span className="kpi-value">{loading ? '—' : k.value}</span>
                                    </div>
                                ))}
                            </div>

                            <div className="crm-section-head">
                                <h2>To do today</h2>
                                <button className="crm-link-btn" onClick={() => selectView('tasks')}>
                                    All tasks →
                                </button>
                            </div>
                            <div className="admin-card todo-card">
                                <TaskList todayOnly onOpenOrder={openOrder} emptyText="Nothing due today. 🎉" />
                            </div>

                            <div className="crm-section-head">
                                <h2>Recent orders</h2>
                                <button className="crm-link-btn" onClick={() => selectView('orders')}>View all →</button>
                            </div>
                            <OrdersTable
                                orders={orders.slice(0, 6)}
                                loading={loading}
                                onOpen={openOrder}
                            />
                        </>
                    )}

                    {/* ---------- ORDERS ---------- */}
                    {view === 'orders' && (
                        <>
                            <div className="orders-toolbar">
                                <div className="filter-chips">
                                    {['all', ...STATUS_ORDER].map((s) => (
                                        <button
                                            key={s}
                                            className={`filter-chip ${statusFilter === s ? 'active' : ''}`}
                                            onClick={() => setStatusFilter(s)}
                                        >
                                            {s === 'all' ? 'All' : STATUS_LABELS[s]}
                                            <span className="filter-count">{counts[s] || 0}</span>
                                        </button>
                                    ))}
                                </div>
                                {isOwner && (
                                    <button className="crm-export" onClick={exportCsv} disabled={filteredOrders.length === 0}>
                                        ↓ Export CSV
                                    </button>
                                )}
                            </div>
                            <OrdersTable orders={filteredOrders} loading={loading} onOpen={openOrder} full />
                        </>
                    )}

                    {/* ---------- SCHEDULE ---------- */}
                    {view === 'schedule' && <AdminSchedule drivers={drivers} onOpen={openOrder} refreshKey={refreshKey} />}

                    {/* ---------- REVENUE ---------- */}
                    {view === 'revenue' && isOwner && <AdminRevenue refreshKey={refreshKey} />}

                    {/* ---------- COMANDĂ NOUĂ (telefon) ---------- */}
                    {view === 'new_order' && (
                        <AdminOrderCreate
                            key={newOrderCustomer?.id || 'new'}
                            drivers={drivers}
                            initialCustomer={newOrderCustomer}
                            onCreated={({ order }) => {
                                load();
                                openOrder(order.id);
                            }}
                            onCancel={() => selectView('orders')}
                        />
                    )}

                    {/* ---------- DISCOUNTS ---------- */}
                    {view === 'discounts' && isOwner && <AdminDiscounts />}
                    {view === 'pricing' && isOwner && <AdminPricing />}
                    {view === 'team' && isOwner && <AdminTeam />}

                    {/* ---------- DRIVERS ---------- */}
                    {view === 'drivers' && (
                        <AdminDrivers drivers={drivers} setDrivers={setDrivers} loading={loading} search={search} onError={setError} />
                    )}

                    {/* ---------- TASKS ---------- */}
                    {view === 'tasks' && <AdminTasks onOpenOrder={openOrder} />}

                    {/* ---------- LEADS ---------- */}
                    {view === 'leads' && (
                        <AdminLeads
                            isOwner={isOwner}
                            onOpenCustomer={isOwner ? (cid) => {
                                selectView('customers');
                                setOpenCustomerId(cid);
                            } : null}
                        />
                    )}

                    {/* ---------- CUSTOMERS ---------- */}
                    {view === 'customers' && isOwner && (
                        <AdminCustomers
                            key={openCustomerId || 'list'}
                            initialOpenId={openCustomerId}
                            search={search}
                            onOpenOrder={openOrder}
                            onNewOrder={(c) => {
                                setNewOrderCustomer(c);
                                selectView('new_order');
                            }}
                        />
                    )}
                </div>
            </main>
        </div>
    );
};

/** Tabelul de comenzi, reutilizat în Overview și Orders. */
const OrdersTable = ({ orders, loading, onOpen, full }) => (
    <div className="admin-table-container">
        <table className="admin-table">
            <thead>
                <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    {full && <th className="col-route">Route</th>}
                    <th>Vehicle</th>
                    <th>Driver</th>
                    <th>Schedule</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th aria-label="Open" />
                </tr>
            </thead>
            <tbody>
                {loading ? (
                    <tr><td colSpan={full ? 9 : 8}><PageLoader label="Loading orders…" compact /></td></tr>
                ) : orders.length === 0 ? (
                    <tr><td colSpan={full ? 9 : 8} className="empty-state">No orders found.</td></tr>
                ) : (
                    orders.map((order) => (
                        <tr key={order.id} className="row-click" onClick={() => onOpen(order.id)}>
                            <td><strong>{order.id}</strong></td>
                            <td>
                                <div className="client-info">
                                    <span>{order.customer?.fullName || order.customer?.email || 'N/A'}</span>
                                    <small>{order.customer?.phone || order.customer?.email || ''}</small>
                                </div>
                            </td>
                            {full && (
                                <td className="col-route">
                                    <div className="client-info route-cell">
                                        <span>{order.pickup?.address}</span>
                                        <small>→ {order.dropoff?.address}</small>
                                    </div>
                                </td>
                            )}
                            <td>{order.special && order.status === 'pending_payment' ? <em className="muted-dash">After call</em> : order.vehicle?.name}</td>
                            <td>
                                {order.driver ? (
                                    <span className="driver-chip">{order.driver.fullName}</span>
                                ) : ['paid', 'confirmed', 'en_route'].includes(order.status) ? (
                                    <span className="driver-chip missing">Unassigned</span>
                                ) : (
                                    <span className="muted-dash">—</span>
                                )}
                            </td>
                            <td>
                                <div className="client-info">
                                    <span>{order.scheduleText}</span>
                                    <small>{fmtDateTime(order.createdAt)}</small>
                                </div>
                            </td>
                            <td><strong>{order.special && !order.special.quoted ? 'Quote' : formatPrice(order.totalAmount)}</strong></td>
                            <td>
                                {specialBadgeText(order) ? <SpecialBadge order={order} /> : <StatusBadge status={order.status} />}
                                {order.special && !specialBadgeText(order) && <SpecialBadge order={order} />}
                            </td>
                            <td className="cell-chevron">›</td>
                        </tr>
                    ))
                )}
            </tbody>
        </table>
    </div>
);

export default AdminDashboard;
