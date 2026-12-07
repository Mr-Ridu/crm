import React, { useEffect, useState } from 'react';
import { Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import type { KpiField } from '../types.ts';
import { Button, InlineAlert, Modal, Select, TextInput } from './ui.tsx';
import { apiFetch } from '../utils/api.ts';

const FIELD_OPTIONS: { value: KpiField; label: string }[] = [
  { value: 'outreach', label: 'New outreach messages (daily count)' },
  { value: 'followup', label: 'Follow-up messages (daily count)' },
  { value: 'replies', label: 'Positive replies (daily count)' },
  { value: 'demos', label: 'Demos / meetings (daily count)' },
  { value: 'closes', label: 'Sales closed (daily count)' },
  { value: 'lead_sheet', label: 'Lead sheet updated (days marked)' },
];

interface EditableMetric {
  label: string;
  field: KpiField;
  dailyTarget: string;
  monthlyTarget: string;
  weight: string;
}

const BLANK: EditableMetric = {
  label: '',
  field: 'outreach',
  dailyTarget: '—',
  monthlyTarget: '100',
  weight: '10',
};

export const KpiSheetEditor: React.FC<{
  open: boolean;
  userId: number | null;
  userName: string;
  month: string;
  onClose: () => void;
  onSaved: () => void;
}> = ({ open, userId, userName, month, onClose, onSaved }) => {
  const [rows, setRows] = useState<EditableMetric[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open || !userId) return;
    let alive = true;
    setLoading(true);
    setError('');
    setNotice('');
    apiFetch(`/api/kpi/metrics?userId=${userId}`)
      .then(async (resp) => {
        if (!alive) return;
        if (!resp.ok) {
          const data = await resp.json().catch(() => ({}));
          setError(data.error || 'Could not load this KPI sheet.');
          setRows([]);
          return;
        }
        const data = await resp.json();
        setRows(
          (data.metrics || []).map((metric: any) => ({
            label: metric.label,
            field: metric.field,
            dailyTarget: metric.dailyTarget,
            monthlyTarget: String(metric.monthlyTarget),
            weight: String(metric.weight),
          }))
        );
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [open, userId]);

  const update = (index: number, patch: Partial<EditableMetric>) =>
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const totalWeight = rows.reduce((sum, row) => sum + (Number(row.weight) || 0), 0);

  const save = async () => {
    if (!userId) return;
    setSaving(true);
    setError('');
    const resp = await apiFetch(`/api/kpi/metrics/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metrics: rows.map((row) => ({
          label: row.label,
          field: row.field,
          dailyTarget: row.dailyTarget,
          monthlyTarget: Number(row.monthlyTarget || 0),
          weight: Number(row.weight || 0),
        })),
      }),
    });
    const data = await resp.json().catch(() => ({}));
    setSaving(false);
    if (!resp.ok) {
      setError(data.error || 'Could not save the KPI sheet.');
      return;
    }
    onSaved();
    onClose();
  };

  const reset = async () => {
    if (!userId) return;
    if (!window.confirm(`Put ${userName} back on the standard 100-point sheet?`)) return;
    setSaving(true);
    setError('');
    const resp = await apiFetch(`/api/kpi/metrics/${userId}/reset`, { method: 'POST' });
    const data = await resp.json().catch(() => ({}));
    setSaving(false);
    if (!resp.ok) {
      setError(data.error || 'Could not reset the KPI sheet.');
      return;
    }
    const reload = await apiFetch(`/api/kpi/metrics?userId=${userId}`);
    if (reload.ok) {
      const fresh = await reload.json();
      setRows(
        (fresh.metrics || []).map((metric: any) => ({
          label: metric.label,
          field: metric.field,
          dailyTarget: metric.dailyTarget,
          monthlyTarget: String(metric.monthlyTarget),
          weight: String(metric.weight),
        }))
      );
    }
    onSaved();
    setNotice('Back on the standard sheet.');
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`KPI sheet — ${userName}`}
      description="Each member has their own metrics, targets and points. Scores are recalculated from the saved daily updates."
      maxWidth="max-w-5xl"
    >
      <div className="space-y-3">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {notice && <InlineAlert tone="success">{notice}</InlineAlert>}

        {loading ? (
          <p className="text-[13px] text-muted">Loading…</p>
        ) : (
          <div className="space-y-2">
            <div className="hidden gap-2 px-1 text-[11px] uppercase tracking-[0.06em] text-faint sm:grid sm:grid-cols-[1.6fr_1.5fr_84px_84px_76px_32px]">
              <span>Metric</span>
              <span>Counted from</span>
              <span>Daily</span>
              <span>Monthly</span>
              <span>Points</span>
              <span />
            </div>
            {rows.map((row, index) => (
              <div
                key={index}
                className="grid gap-1.5 rounded-lg border border-line p-2 sm:grid-cols-[1.6fr_1.5fr_84px_84px_76px_32px] sm:items-center sm:border-0 sm:p-0"
              >
                <TextInput
                  value={row.label}
                  onChange={(e) => update(index, { label: e.target.value })}
                  placeholder="Metric name"
                  aria-label={`Metric ${index + 1} name`}
                  className="h-9 w-full text-[13px]"
                />
                <Select
                  value={row.field}
                  onChange={(e) => update(index, { field: e.target.value as KpiField })}
                  aria-label={`Metric ${index + 1} source`}
                  className="h-9 w-full text-[13px]"
                >
                  {FIELD_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
                <TextInput
                  value={row.dailyTarget}
                  onChange={(e) => update(index, { dailyTarget: e.target.value })}
                  placeholder="20–25"
                  aria-label={`Metric ${index + 1} daily target`}
                  className="h-9 w-full text-[13px]"
                />
                <TextInput
                  type="number"
                  min={1}
                  value={row.monthlyTarget}
                  onChange={(e) => update(index, { monthlyTarget: e.target.value })}
                  aria-label={`Metric ${index + 1} monthly target`}
                  className="h-9 w-full text-[13px] tnum"
                />
                <TextInput
                  type="number"
                  min={1}
                  max={100}
                  value={row.weight}
                  onChange={(e) => update(index, { weight: e.target.value })}
                  aria-label={`Metric ${index + 1} points`}
                  className="h-9 w-full text-[13px] tnum"
                />
                <button
                  type="button"
                  onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}
                  aria-label={`Remove metric ${index + 1}`}
                  title="Remove metric"
                  className="ml-auto rounded-md p-1.5 text-faint transition-colors hover:bg-danger-soft hover:text-danger-text sm:ml-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setRows((prev) => [...prev, { ...BLANK }])}
                disabled={rows.length >= 12}
              >
                <Plus className="w-4 h-4" /> Add metric
              </Button>
              <span className={`tnum text-[12px] ${totalWeight === 100 ? 'text-muted' : 'text-warning-text'}`}>
                Total points: {totalWeight}
                {totalWeight === 100 ? '' : ' (the sheet does not have to add to 100)'}
              </span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={reset} disabled={saving || !userId}>
            <RotateCcw className="w-3.5 h-3.5" /> Standard sheet
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={save}
              disabled={saving || rows.length === 0}
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving…' : 'Save sheet'}
            </Button>
          </div>
        </div>
        <p className="text-[11px] text-faint">
          The sheet applies to every month; {month} is the month currently on screen.
        </p>
      </div>
    </Modal>
  );
};
