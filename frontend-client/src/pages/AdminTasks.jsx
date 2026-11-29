import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { PageLoader } from '../components/Spinner';

const addDays = (iso, n) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + n * 864e5).toISOString().slice(0, 10);
const fmtDay = (iso, today) => {
    if (iso === today) return 'Today';
    if (iso === addDays(today, 1)) return 'Tomorrow';
    if (iso === addDays(today, -1)) return 'Yesterday';
    return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
};

/** Formular scurt pentru o sarcină nouă (opțional legată de o comandă sau un client). */
export const TaskQuickAdd = ({ orderCode = null, customerId = null, onAdded, compact = false }) => {
    const [title, setTitle] = useState('');
    const [dueDate, setDueDate] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    useEffect(() => {
        if (!dueDate) {
            const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
            setDueDate(d);
        }
    }, [dueDate]);
    const add = async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr('');
        try {
            const { task } = await api.adminAddTask({ title: title.trim(), dueDate, orderCode, customerId });
            setTitle('');
            onAdded?.(task);
        } catch (e2) {
            setErr(e2.message);
        } finally {
            setBusy(false);
        }
    };
    return (
        <form className={`task-quick ${compact ? 'compact' : ''}`} onSubmit={add}>
            <input
                className="crm-select"
                name="taskTitle"
                placeholder={orderCode ? 'Reminder for this order, e.g. “Call to confirm access”' : customerId ? 'Reminder for this customer, e.g. “Call back Tuesday”' : 'What needs to be done?'}
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
            />
            <input className="crm-select" type="date" name="taskDue" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            <button className="crm-primary-btn" disabled={busy || title.trim().length < 2 || !dueDate}>
                {busy ? 'Adding…' : 'Add'}
            </button>
            {err && <p className="form-inline-error">{err}</p>}
        </form>
    );
};

const TaskItem = ({ t, today, team, onChange, onOpenOrder }) => {
    const overdue = !t.doneAt && t.dueDate < today;
    const toggle = async () => onChange((await api.adminUpdateTask(t.id, { done: !t.doneAt })).task);
    const assign = async (id) => onChange((await api.adminUpdateTask(t.id, { assigneeId: id || null })).task);
    const postpone = async () => onChange((await api.adminUpdateTask(t.id, { dueDate: addDays(t.dueDate < today ? today : t.dueDate, 1) })).task);
    const remove = async () => {
        if (!window.confirm('Delete this task?')) return;
        await api.adminDeleteTask(t.id);
        onChange(null, t.id);
    };
    return (
        <li className={`task-item ${t.doneAt ? 'done' : ''} ${overdue ? 'overdue' : ''}`}>
            <button type="button" className="task-check" aria-label={t.doneAt ? 'Mark as not done' : 'Mark as done'} onClick={toggle}>
                {t.doneAt ? '✓' : ''}
            </button>
            <div className="task-body">
                <strong>{t.title}</strong>
                <span className="task-meta">
                    <span className={overdue ? 'task-due overdue' : 'task-due'}>{fmtDay(t.dueDate, today)}</span>
                    {t.orderCode && (
                        <button type="button" className="crm-link-btn" onClick={() => onOpenOrder?.(t.orderCode)}>
                            {t.orderCode}
                        </button>
                    )}
                    {t.customer && <span>· {t.customer.fullName}</span>}
                    {t.doneAt ? <span>· done by {t.doneBy}</span> : t.createdBy ? <span>· by {t.createdBy}</span> : null}
                </span>
            </div>
            {!t.doneAt && (
                <div className="task-actions">
                    <select className="crm-select" name={`assignee-${t.id}`} value={t.assignee?.id || ''} onChange={(e) => assign(Number(e.target.value))}>
                        <option value="">Anyone</option>
                        {team.map((m) => (
                            <option key={m.id} value={m.id}>
                                {m.fullName}
                            </option>
                        ))}
                    </select>
                    <button className="crm-ghost-btn" title="Move to the next day" onClick={postpone}>
                        +1 day
                    </button>
                </div>
            )}
            <button className="crm-link-btn task-del" aria-label="Delete task" onClick={remove}>
                ×
            </button>
        </li>
    );
};

/** Lista sarcinilor (folosită pe pagina Tasks, în Overview, în comandă și în fișa clientului). */
export const TaskList = ({ filter = {}, todayOnly = false, onOpenOrder, emptyText = 'Nothing to do. 🎉', showDone = false }) => {
    const [data, setData] = useState(null);
    const [done, setDone] = useState(null);
    const load = useCallback(() => {
        api.adminTasks(filter)
            .then(setData)
            .catch(() => setData({ tasks: [], team: [], today: '' }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filter.order, filter.customer]);
    useEffect(load, [load]);

    if (!data) return <PageLoader label="Loading tasks…" compact />;
    const { today, team } = data;
    let tasks = data.tasks;
    if (todayOnly) tasks = tasks.filter((t) => t.dueDate <= today);
    const update = (task, deletedId) => {
        setData((d) => ({
            ...d,
            tasks: deletedId ? d.tasks.filter((x) => x.id !== deletedId) : task.doneAt ? d.tasks.filter((x) => x.id !== task.id) : d.tasks.some((x) => x.id === task.id) ? d.tasks.map((x) => (x.id === task.id ? task : x)) : [...d.tasks, task].sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        }));
        if (done) setDone(null);
    };

    const groups = todayOnly
        ? [['', tasks]]
        : [
              ['Overdue', tasks.filter((t) => t.dueDate < today)],
              ['Today', tasks.filter((t) => t.dueDate === today)],
              ['Upcoming', tasks.filter((t) => t.dueDate > today)]
          ];

    return (
        <div className="task-list">
            {tasks.length === 0 && <p className="job-muted">{emptyText}</p>}
            {groups.map(([label, list]) =>
                list.length ? (
                    <div key={label || 'all'}>
                        {label && <h4 className={`task-group ${label === 'Overdue' ? 'overdue' : ''}`}>{label}</h4>}
                        <ul>
                            {list.map((t) => (
                                <TaskItem key={t.id} t={t} today={today} team={team} onChange={update} onOpenOrder={onOpenOrder} />
                            ))}
                        </ul>
                    </div>
                ) : null
            )}
            {showDone && (
                <div className="task-done-wrap">
                    {done === null ? (
                        <button className="crm-link-btn" onClick={() => api.adminTasks({ ...filter, status: 'done' }).then((d) => setDone(d.tasks))}>
                            Show completed
                        </button>
                    ) : (
                        <>
                            <h4 className="task-group">Completed</h4>
                            <ul>
                                {done.map((t) => (
                                    <TaskItem
                                        key={t.id}
                                        t={t}
                                        today={today}
                                        team={team}
                                        onChange={(task, del) => {
                                            setDone(null);
                                            if (task && !task.doneAt) load();
                                            if (del) load();
                                        }}
                                        onOpenOrder={onOpenOrder}
                                    />
                                ))}
                            </ul>
                        </>
                    )}
                </div>
            )}
            <TaskQuickAdd orderCode={filter.order || null} customerId={filter.customer || null} onAdded={(t) => update(t)} />
        </div>
    );
};

/** Pagina Tasks. */
const AdminTasks = ({ onOpenOrder }) => (
    <div className="admin-card">
        <h3>Tasks &amp; reminders</h3>
        <p className="discount-admin-hint">Call-backs, confirmations, follow-ups. Link a task to an order or a customer from their page.</p>
        <TaskList onOpenOrder={onOpenOrder} showDone />
    </div>
);

export default AdminTasks;
