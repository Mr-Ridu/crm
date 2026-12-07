import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Pencil, Save, SlidersHorizontal, Target } from 'lucide-react';
import type { KpiField, KpiSummary, KpiTeamRow, KpiUpdate, User } from '../types.ts';
import { KpiSheetEditor } from './KpiSheetEditor.tsx';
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

type FormState = {
  workDate: string;
  outreach: string;
  followup: string;
  replies: string;
  demos: string;
  closes: string;
  closesDetail: string;
  note: string;
  leadSheet: boolean;
};

function localDateString(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const today = () => localDateString();
const thisMonth = () => localDateString().slice(0, 7);

function emptyForm(): FormState {
  return {
    workDate: today(),
    outreach: '',
    followup: '',
    replies: '',
    demos: '',
    closes: '',
    closesDetail: '',
    note: '',
    leadSheet: true,
  };
}

function formFromUpdate(update: KpiUpdate): FormState {
  return {
    workDate: update.workDate,
    outreach: String(update.outreach),
    followup: String(update.followup),
    replies: String(update.replies),
    demos: String(update.demos),
    closes: String(update.closes),
    closesDetail: update.closesDetail,
    note: update.note,
    leadSheet: update.leadSheet,
  };
}

function formatDay(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

const NUMBER_FIELDS: { key: keyof FormState; label: string; hint: string; scored: boolean }[] = [
  { key: 'outreach', label: 'New outreach messages', hint: 'FB / Insta / LinkedIn / WhatsApp', scored: true },
  { key: 'followup', label: 'Follow-up messages', hint: 'Second touch on interested centres', scored: true },
  { key: 'replies', label: 'Positive replies', hint: 'Deal is being discussed', scored: false },
  { key: 'demos', label: 'Offer / demo presented', hint: 'Software demo or meeting confirmed', scored: true },
  { key: 'closes', label: 'Sales closed today', hint: 'DiagnosticPro deals signed', scored: true },
];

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
  const [sheetUserId, setSheetUserId] = useState<number | null>(null);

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
    setForm(data.today ? formFromUpdate(data.today) : emptyForm());
  }, [month, viewingId]);

  const loadTeam = useCallback(async () => {
    const resp = await apiFetch(`/api/kpi/team?month=${encodeURIComponent(month)}`);
    if (!resp.ok) return;
    setTeam(await resp.json());
  }, [month]);

  useEffect(() => {
    setLoading(true);
    Promise.all([loadSummary(), loadTeam()]).finally(() => setLoading(false));
  }, [loadSummary, loadTeam]);

  const prettyMonth = useMemo(() => monthLabel(month), [month]);

  const updateField = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const saveWork = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    setNotice('');
    const resp = await apiFetch('/api/kpi/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workDate: form.workDate || today(),
        outreach: Number(form.outreach || 0),
        followup: Number(form.followup || 0),
        replies: Number(form.replies || 0),
        demos: Number(form.demos || 0),
        closes: Number(form.closes || 0),
        closesDetail: form.closesDetail,
        leadSheet: form.leadSheet,
        note: form.note,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    setSaving(false);
    if (!resp.ok) {
      setFormError(data.error || 'Could not save your update.');
      return;
    }
    setNotice(
      `Saved ${data.workDate}. This month’s score is now ${data.score} / ${data.maxScore}.`
    );
    await Promise.all([loadSummary(), loadTeam()]);
  };

  const editUpdate = (update: KpiUpdate) => {
    setForm(formFromUpdate(update));
    setNotice('');
    setFormError('');
  };

  return (
    <div className="space-y-3">
      <PageHeader
        eyebrow="Performance"
        title="KPI"
        description={
          isAdmin
            ? 'Set each member’s KPI sheet and follow their score. Members see only their own KPI and their own daily updates.'
            : 'Your KPI sheet is set by the admin. Fill your daily work update and the score is calculated for you.'
        }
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
              className="h-9 w-[150px] text-[13px]"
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
          {/* ---- Score card ---- */}
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <Avatar name={summary.name} color={summary.avatarColor} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-semibold text-ink">{summary.name}</p>
                  <p className="text-[12px] text-muted">
                    {prettyMonth} · {summary.daysReported} day{summary.daysReported === 1 ? '' : 's'} updated
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {isAdmin && summary.teamSize > 1 && (
                  <Badge tone="info">
                    Rank {summary.rank} of {summary.teamSize}
                  </Badge>
                )}
                <Badge
                  tone={
                    summary.score >= summary.maxScore
                      ? 'success'
                      : summary.score >= summary.maxScore * 0.6
                        ? 'info'
                        : 'warning'
                  }
                >
                  Score {summary.score} / {summary.maxScore}
                </Badge>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              <Stat label="Score" value={`${summary.score} / ${summary.maxScore}`} tone="brand" />
              <Stat label="Days reported" value={summary.daysReported} />
              <Stat
                label="Deals closed"
                value={summary.metrics.find((m) => m.field === 'closes')?.achieved ?? 0}
                tone="success"
              />
              <Stat
                label="Demos done"
                value={summary.metrics.find((m) => m.field === 'demos')?.achieved ?? 0}
              />
            </div>

            <div className="mt-3">
              <div className="h-2 w-full overflow-hidden rounded-full bg-canvas">
                <div
                  className="h-full rounded-full bg-brand transition-[width] duration-500"
                  style={{
                    width: `${summary.maxScore > 0 ? Math.min((summary.score / summary.maxScore) * 100, 100) : 0}%`,
                  }}
                />
              </div>
            </div>
          </Card>

          {/* ---- The 5-metric sheet ---- */}
          <Card className="p-0">
            <div className="border-b border-line px-4 py-3">
              <SectionTitle right={<span className="text-[12px] text-muted">{prettyMonth}</span>}>
                KPI score sheet
              </SectionTitle>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-[13px]">
                <thead>
                  <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.06em] text-faint">
                    <th className="px-4 py-2 font-semibold">Metric</th>
                    <th className="px-2 py-2 font-semibold whitespace-nowrap">Daily target</th>
                    <th className="px-2 py-2 font-semibold whitespace-nowrap">Monthly target</th>
                    <th className="px-2 py-2 font-semibold whitespace-nowrap">Weight</th>
                    <th className="px-2 py-2 font-semibold whitespace-nowrap">Achieved</th>
                    <th className="px-4 py-2 text-right font-semibold whitespace-nowrap">Earned</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.metrics.map((metric, index) => (
                    <tr key={metric.id} className="border-b border-line last:border-0">
                      <td className="px-4 py-2.5">
                        <span className="tnum mr-1.5 text-[11px] text-faint">{index + 1}. </span>
                        <span className="text-ink">{metric.label}</span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-muted">{metric.dailyTarget}</td>
                      <td className="tnum whitespace-nowrap px-2 py-2.5 text-muted">
                        {metric.monthlyTarget}
                        {metric.field === 'lead_sheet' ? ' days' : ''}
                      </td>
                      <td className="tnum whitespace-nowrap px-2 py-2.5 text-muted">{metric.weight}</td>
                      <td className="tnum whitespace-nowrap px-2 py-2.5">
                        <span className="text-ink">{metric.achieved}</span>
                        <span className="text-[11px] text-faint"> · {metric.percent}%</span>
                      </td>
                      <td className="tnum whitespace-nowrap px-4 py-2.5 text-right font-semibold text-ink">
                        {metric.earned} / {metric.weight}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-canvas">
                    <td className="px-4 py-2.5 font-semibold text-ink" colSpan={3}>
                      Total score
                    </td>
                    <td className="tnum px-2 py-2.5 font-semibold text-ink">{summary.maxScore}</td>
                    <td className="px-2 py-2.5" />
                    <td className="tnum px-4 py-2.5 text-right font-semibold text-ink">
                      {summary.score} / {summary.maxScore}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="border-t border-line px-4 py-2 text-[12px] text-muted">
              Earned = points × (achieved ÷ monthly target), each metric capped at its full points.
              {isAdmin
                ? ` Monthly targets assume ${summary.workingDays} working days.`
                : ' Metrics, targets and points are set for you by the admin.'}
            </p>
          </Card>

          {/* ---- Daily work update ---- */}
          {canEdit && (
            <Card className="p-4">
              <SectionTitle
                right={
                  <span className="text-[12px] text-muted">
                    One update per day — saving again overwrites that day.
                  </span>
                }
              >
                Daily work update
              </SectionTitle>
              <form onSubmit={saveWork} className="space-y-3">
                {formError && <InlineAlert tone="danger">{formError}</InlineAlert>}
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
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
                  {NUMBER_FIELDS.filter((field) =>
                    summary.usedFields.includes(field.key as KpiField)
                  ).map((field) => (
                    <div key={String(field.key)}>
                      <label
                        htmlFor={`kpi-${String(field.key)}`}
                        className="mb-1 block text-[12px] font-semibold text-ink"
                      >
                        {field.label}
                      </label>
                      <TextInput
                        id={`kpi-${String(field.key)}`}
                        type="number"
                        min={0}
                        inputMode="numeric"
                        placeholder="0"
                        value={String(form[field.key] ?? '')}
                        onChange={(e) => updateField(field.key, e.target.value)}
                        className="h-9 w-full text-[13px] tnum"
                      />
                      <p className="mt-0.5 text-[11px] text-faint">{field.scored ? field.hint : `${field.hint} · not scored`}</p>
                    </div>
                  ))}
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {summary.usedFields.includes('closes') && (
                  <div>
                    <label htmlFor="kpi-closes-detail" className="mb-1 block text-[12px] font-semibold text-ink">
                      Client name &amp; package value
                    </label>
                    <TextInput
                      id="kpi-closes-detail"
                      value={form.closesDetail}
                      onChange={(e) => updateField('closesDetail', e.target.value)}
                      placeholder="e.g. Al-Hera Diagnostic — DiagnosticPro Basic, 15,000৳"
                      className="h-9 w-full text-[13px]"
                    />
                  </div>
                  )}
                  <div>
                    <label htmlFor="kpi-note" className="mb-1 block text-[12px] font-semibold text-ink">
                      Special note / tomorrow’s follow-up
                    </label>
                    <Textarea
                      id="kpi-note"
                      rows={2}
                      value={form.note}
                      onChange={(e) => updateField('note', e.target.value)}
                      placeholder="Who asked for a call/meeting and at what time…"
                      className="w-full text-[13px]"
                    />
                  </div>
                </div>

                {summary.usedFields.includes('lead_sheet') && (
                  <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
                    <input
                      type="checkbox"
                      checked={form.leadSheet}
                      onChange={(e) => updateField('leadSheet', e.target.checked)}
                      className="h-4 w-4 cursor-pointer accent-[var(--brand,#4f46e5)]"
                    />
                    Lead sheet / call report updated today
                    <span className="text-[11px] text-faint">(counts as a reported day)</span>
                  </label>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-muted">
                    Only the metrics on this member’s sheet count toward the score.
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

          {/* ---- Month history ---- */}
          <Card className="p-4">
            <SectionTitle
              right={
                <span className="tnum text-[12px] text-muted">
                  {summary.updates.length} {summary.updates.length === 1 ? 'entry' : 'entries'}
                </span>
              }
            >
              Updates in {prettyMonth}
            </SectionTitle>
            {summary.updates.length === 0 ? (
              <EmptyState
                icon={<Target className="w-5 h-5" />}
                title="No updates yet"
                description="Fill the daily form above — every saved day feeds this month’s score."
              />
            ) : (
              <ul className="divide-y divide-line">
                {summary.updates.map((update) => (
                  <li key={update.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-ink">{formatDay(update.workDate)}</p>
                      <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-muted">
                        {update.outreach > 0 && <span>{update.outreach} outreach</span>}
                        {update.followup > 0 && <span>{update.followup} follow-ups</span>}
                        {update.replies > 0 && <span>{update.replies} positive replies</span>}
                        {update.demos > 0 && <span>{update.demos} demos</span>}
                        {update.closes > 0 && <span>{update.closes} closed</span>}
                        {update.leadSheet && <span className="text-success-text">lead sheet ✓</span>}
                      </p>
                      {update.closesDetail && (
                        <p className="mt-0.5 truncate text-[12px] text-ink">{update.closesDetail}</p>
                      )}
                      {update.note && (
                        <p className="mt-0.5 truncate text-[12px] text-muted">{update.note}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {canEdit && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => editUpdate(update)}
                          aria-label={`Edit ${formatDay(update.workDate)}`}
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

          {/* ---- Team score (admin) ---- */}
          {isAdmin && (
            <Card className="p-4">
              <SectionTitle right={<span className="text-[12px] text-muted">{prettyMonth}</span>}>
                Team KPI score
              </SectionTitle>
              <div className="space-y-2.5">
                {team.map((row) => (
                  <div
                    key={row.userId}
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-2.5 py-2"
                  >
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
                        {row.daysReported === 0 && <Badge tone="warning">No updates</Badge>}
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                        <div
                          className={`h-full rounded-full ${row.score >= row.maxScore ? 'bg-success-text' : 'bg-brand'}`}
                          style={{
                            width: `${row.maxScore > 0 ? Math.min((row.score / row.maxScore) * 100, 100) : 0}%`,
                          }}
                        />
                      </div>
                      <p className="mt-0.5 tnum text-[11px] text-muted">
                        {row.score} / {row.maxScore} · {row.daysReported} day
                        {row.daysReported === 1 ? '' : 's'} updated
                        {row.lastLogDate ? ` · last ${row.lastLogDate}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setSheetUserId(row.userId)}
                        aria-label={`Edit KPI sheet for ${row.name}`}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" /> Sheet
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setViewingId(row.userId === currentUser.id ? null : row.userId)}
                      >
                        View
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {isAdmin && (
            <KpiSheetEditor
              open={sheetUserId !== null}
              userId={sheetUserId}
              userName={team.find((row) => row.userId === sheetUserId)?.name || ''}
              month={month}
              onClose={() => setSheetUserId(null)}
              onSaved={() => {
                loadSummary();
                loadTeam();
              }}
            />
          )}
        </>
      ) : null}
    </div>
  );
};
