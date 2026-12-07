import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Pencil, Save, Target, TrendingUp } from 'lucide-react';
import type { KpiField, KpiLog, KpiSummary, KpiTeamRow, User } from '../types.ts';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  InlineAlert,
  PageHeader,
  SectionTitle,
  Select,
  Stat,
  Textarea,
  TextInput,
} from './ui.tsx';
import { apiFetch } from '../utils/api.ts';

const FIELDS: { key: KpiField; label: string; hint: string }[] = [
  { key: 'calls', label: 'Calls', hint: '1 point each' },
  { key: 'whatsapp', label: 'WhatsApp', hint: '1 point each' },
  { key: 'followups', label: 'Follow-ups', hint: '2 points each' },
  { key: 'meetings', label: 'Meetings', hint: '3 points each' },
  { key: 'closed', label: 'Leads closed', hint: '5 points each' },
];

type FormState = Record<KpiField, string> & { note: string; workDate: string };

function localDateString(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const today = () => localDateString();
const thisMonth = () => localDateString().slice(0, 7);

function emptyForm(workDate = today()): FormState {
  return {
    workDate,
    calls: '',
    whatsapp: '',
    followups: '',
    meetings: '',
    closed: '',
    note: '',
  };
}

function formFromLog(log: KpiLog): FormState {
  return {
    workDate: log.workDate,
    calls: String(log.calls),
    whatsapp: String(log.whatsapp),
    followups: String(log.followups),
    meetings: String(log.meetings),
    closed: String(log.closed),
    note: log.note,
  };
}

function formatDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function monthLabel(month: string): string {
  const d = new Date(`${month}-01T00:00:00`);
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export const KpiView: React.FC<{ users: User[]; currentUser: User }> = ({ users, currentUser }) => {
  const isAdmin = currentUser.role === 'admin';

  const [month, setMonth] = useState(thisMonth());
  const [viewingId, setViewingId] = useState<number | null>(null);
  const [summary, setSummary] = useState<KpiSummary | null>(null);
  const [team, setTeam] = useState<KpiTeamRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [targetDraft, setTargetDraft] = useState<Record<number, string>>({});
  const [savingTarget, setSavingTarget] = useState<number | null>(null);

  const canEdit = viewingId === null || viewingId === currentUser.id;

  const loadSummary = useCallback(async () => {
    const query = new URLSearchParams({ month });
    if (viewingId) query.set('userId', String(viewingId));
    const resp = await apiFetch(`/api/kpi/summary?${query.toString()}`);
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      setError(data.error || 'Could not load the KPI summary.');
      setSummary(null);
      return;
    }
    setError('');
    const data: KpiSummary = await resp.json();
    setSummary(data);
    setForm(data.today ? formFromLog(data.today) : emptyForm());
  }, [month, viewingId]);

  const loadTeam = useCallback(async () => {
    const resp = await apiFetch(`/api/kpi/team?month=${encodeURIComponent(month)}`);
    if (!resp.ok) return;
    const rows: KpiTeamRow[] = await resp.json();
    setTeam(rows);
    setTargetDraft(
      Object.fromEntries(rows.map((r) => [r.userId, r.target ? String(r.target) : '']))
    );
  }, [month]);

  useEffect(() => {
    setLoading(true);
    Promise.all([loadSummary(), loadTeam()]).finally(() => setLoading(false));
  }, [loadSummary, loadTeam]);

  const monthOptions = useMemo(() => monthLabel(month), [month]);

  const updateField = (key: keyof FormState, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const saveWork = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    setNotice('');
    const payload = {
      workDate: form.workDate || today(),
      calls: Number(form.calls || 0),
      whatsapp: Number(form.whatsapp || 0),
      followups: Number(form.followups || 0),
      meetings: Number(form.meetings || 0),
      closed: Number(form.closed || 0),
      note: form.note,
    };
    const resp = await apiFetch('/api/kpi/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    setSaving(false);
    if (!resp.ok) {
      setFormError(data.error || 'Could not save your update.');
      return;
    }
    setNotice(`Saved ${payload.workDate} — ${data.points} points.`);
    await Promise.all([loadSummary(), loadTeam()]);
  };

  const saveTarget = async (userId: number) => {
    const raw = targetDraft[userId];
    setSavingTarget(userId);
    setError('');
    setNotice('');
    const resp = await apiFetch('/api/kpi/target', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, month, target: Number(raw === '' ? 0 : raw) }),
    });
    const data = await resp.json().catch(() => ({}));
    setSavingTarget(null);
    if (!resp.ok) {
      setError(data.error || 'Could not save the KPI target.');
      return;
    }
    setNotice(`Target updated for ${team.find((r) => r.userId === userId)?.name || 'member'}.`);
    await Promise.all([loadSummary(), loadTeam()]);
  };

  const editLog = (log: KpiLog) => {
    setForm(formFromLog(log));
    setNotice('');
    setFormError('');
  };

  const weightHint = summary?.weights;

  return (
    <div className="space-y-3">
      <PageHeader
        eyebrow="Performance"
        title="KPI"
        description="Type in what you did today — points are calculated for you. Admin sets the monthly target for each member."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <Select
                value={viewingId === null ? 'me' : String(viewingId)}
                onChange={(e) => setViewingId(e.target.value === 'me' ? null : Number(e.target.value))}
                aria-label="Whose KPI to show"
                className="h-9 text-[13px]"
              >
                <option value="me">{currentUser.name} (me)</option>
                {users
                  .filter((u) => u.id !== currentUser.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </Select>
            )}
            <TextInput
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value || thisMonth())}
              aria-label="KPI month"
              className="h-9 text-[13px] w-[150px]"
            />
          </div>
        }
      />

      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      {notice && (
        <InlineAlert tone="success">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> {notice}
          </span>
        </InlineAlert>
      )}

      {loading && !summary ? (
        <Card className="p-6 text-[13px] text-muted">Loading KPI…</Card>
      ) : summary ? (
        <>
          {/* -------- This month at a glance -------- */}
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar name={summary.name} color={summary.avatarColor} size="sm" />
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-ink truncate">{summary.name}</p>
                  <p className="text-[12px] text-muted">
                    {monthOptions} · {summary.daysLogged} day{summary.daysLogged === 1 ? '' : 's'} logged
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {summary.teamSize > 1 && (
                  <Badge tone="info">
                    Rank {summary.rank} of {summary.teamSize}
                  </Badge>
                )}
                {summary.target > 0 ? (
                  <Badge tone={summary.percent >= 100 ? 'success' : summary.percent >= 60 ? 'info' : 'warning'}>
                    {summary.percent}% of target
                  </Badge>
                ) : (
                  <Badge tone="neutral">No target set</Badge>
                )}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <Stat label="KPI points" value={summary.points} tone="brand" />
              <Stat label="Monthly target" value={summary.target || '—'} />
              <Stat
                label="Remaining"
                value={summary.target > 0 ? Math.max(summary.target - summary.points, 0) : '—'}
                tone="warning"
              />
              <Stat
                label="Per day needed"
                value={summary.target > 0 ? Math.ceil(Math.max(summary.target - summary.points, 0) / daysLeft()) : '—'}
              />
            </div>

            <div className="mt-3">
              <div className="h-2 w-full overflow-hidden rounded-full bg-canvas">
                <div
                  className="h-full rounded-full bg-brand transition-[width] duration-500"
                  style={{ width: `${Math.min(summary.target > 0 ? summary.percent : 0, 100)}%` }}
                />
              </div>
              <p className="mt-1.5 text-[12px] text-muted">
                {summary.target > 0
                  ? `${summary.points} of ${summary.target} points · ${Math.max(summary.target - summary.points, 0)} left`
                  : 'Ask an admin to set your monthly target.'}
              </p>
            </div>

            <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {FIELDS.map((field) => {
                const cell = summary.breakdown[field.key];
                return (
                  <div key={field.key} className="rounded-lg border border-line px-2.5 py-2">
                    <p className="text-[11px] uppercase tracking-[0.06em] text-faint">{field.label}</p>
                    <p className="tnum text-[15px] font-semibold text-ink">{cell?.count ?? 0}</p>
                    <p className="text-[11px] text-muted">
                      {cell?.points ?? 0} pts{weightHint ? ` · ${weightHint[field.key]}×` : ''}
                    </p>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* -------- Daily work update -------- */}
          {canEdit && (
            <Card className="p-4">
              <SectionTitle
                right={
                  <span className="text-[12px] text-muted">
                    One update per day — saving again overwrites that day.
                  </span>
                }
              >
                Today’s work update
              </SectionTitle>
              <form onSubmit={saveWork} className="space-y-3">
                {formError && <InlineAlert tone="danger">{formError}</InlineAlert>}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  <div>
                    <label htmlFor="kpi-date" className="mb-1 block text-[12px] font-semibold text-ink">
                      Date
                    </label>
                    <TextInput
                      id="kpi-date"
                      type="date"
                      max={today()}
                      value={form.workDate}
                      onChange={(e) => updateField('workDate', e.target.value)}
                      className="h-9 w-full text-[13px]"
                    />
                  </div>
                  {FIELDS.map((field) => (
                    <div key={field.key}>
                      <label
                        htmlFor={`kpi-${field.key}`}
                        className="mb-1 block text-[12px] font-semibold text-ink"
                      >
                        {field.label}
                      </label>
                      <TextInput
                        id={`kpi-${field.key}`}
                        type="number"
                        min={0}
                        inputMode="numeric"
                        placeholder="0"
                        value={form[field.key]}
                        onChange={(e) => updateField(field.key, e.target.value)}
                        className="h-9 w-full text-[13px] tnum"
                      />
                    </div>
                  ))}
                </div>
                <div>
                  <label htmlFor="kpi-note" className="mb-1 block text-[12px] font-semibold text-ink">
                    Note (optional)
                  </label>
                  <Textarea
                    id="kpi-note"
                    rows={2}
                    value={form.note}
                    onChange={(e) => updateField('note', e.target.value)}
                    placeholder="What did you work on today? Which area, how many shops…"
                    className="w-full text-[13px]"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-muted">
                    Points: calls 1 · WhatsApp 1 · follow-ups 2 · meetings 3 · closed 5
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setForm(emptyForm());
                        setFormError('');
                      }}
                    >
                      Clear
                    </Button>
                    <Button type="submit" variant="primary" disabled={saving}>
                      <Save className="w-4 h-4" />
                      {saving ? 'Saving…' : 'Save update'}
                    </Button>
                  </div>
                </div>
              </form>
            </Card>
          )}

          {/* -------- This month's updates -------- */}
          <Card className="p-4">
            <SectionTitle
              right={
                <span className="tnum text-[12px] text-muted">
                  {summary.logs.length} {summary.logs.length === 1 ? 'entry' : 'entries'}
                </span>
              }
            >
              Updates in {monthOptions}
            </SectionTitle>
            {summary.logs.length === 0 ? (
              <EmptyState
                icon={<Target className="w-5 h-5" />}
                title="No updates yet"
                description="Fill the daily form above — every saved day adds to this month’s KPI points."
              />
            ) : (
              <ul className="divide-y divide-line">
                {summary.logs.map((log) => (
                  <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-ink">{formatDay(log.workDate)}</p>
                      <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-muted">
                        {log.calls > 0 && <span>{log.calls} calls</span>}
                        {log.whatsapp > 0 && <span>{log.whatsapp} WhatsApp</span>}
                        {log.followups > 0 && <span>{log.followups} follow-ups</span>}
                        {log.meetings > 0 && <span>{log.meetings} meetings</span>}
                        {log.closed > 0 && <span>{log.closed} closed</span>}
                        {log.note && <span className="truncate max-w-full">{log.note}</span>}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge tone="brand">{log.points} pts</Badge>
                      {canEdit && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => editLog(log)}
                          aria-label={`Edit ${formatDay(log.workDate)}`}
                        >
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* -------- Team targets (admin) -------- */}
          {isAdmin && (
            <Card className="p-4">
              <SectionTitle
                right={<span className="text-[12px] text-muted">{monthOptions}</span>}
              >
                Team KPI — set monthly targets
              </SectionTitle>
              <div className="space-y-2.5">
                {team.map((row) => {
                  const percent = row.target > 0 ? Math.round((row.points / row.target) * 100) : 0;
                  return (
                    <div
                      key={row.userId}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-2.5 py-2"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <Avatar name={row.name} color={row.avatarColor} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingId(row.userId === currentUser.id ? null : row.userId)}
                              className="truncate text-[13px] font-semibold text-ink hover:underline"
                            >
                              {row.name}
                            </button>
                            {row.role === 'admin' && <Badge tone="neutral">Admin</Badge>}
                            {row.daysLogged === 0 && <Badge tone="warning">No updates</Badge>}
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                            <div
                              className={`h-full rounded-full ${percent >= 100 ? 'bg-success-text' : 'bg-brand'}`}
                              style={{ width: `${Math.min(percent, 100)}%` }}
                            />
                          </div>
                          <p className="mt-0.5 tnum text-[11px] text-muted">
                            {row.points} pts{row.target > 0 ? ` / ${row.target}` : ''} · {row.daysLogged}{' '}
                            day{row.daysLogged === 1 ? '' : 's'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <TextInput
                          type="number"
                          min={0}
                          inputMode="numeric"
                          value={targetDraft[row.userId] ?? ''}
                          onChange={(e) =>
                            setTargetDraft((prev) => ({ ...prev, [row.userId]: e.target.value }))
                          }
                          placeholder="Target"
                          aria-label={`KPI target for ${row.name}`}
                          className="h-9 w-[92px] text-[13px] tnum"
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => saveTarget(row.userId)}
                          disabled={savingTarget === row.userId}
                        >
                          {savingTarget === row.userId ? 'Saving…' : 'Set'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 flex items-center gap-1.5 text-[12px] text-muted">
                <TrendingUp className="w-3.5 h-3.5" />
                A target of 0 hides the progress bar for that member.
              </p>
            </Card>
          )}
        </>
      ) : null}
    </div>
  );
};

function daysLeft(): number {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return Math.max(last - now.getDate() + 1, 1);
}
