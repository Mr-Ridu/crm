import type express from 'express';
import { db } from './db.ts';

// One working month = 26 days; the default "report & quality" metric counts them.
export const KPI_WORKING_DAYS = 26;

// Counters a KPI metric can be fed from (one row per day in kpi_updates).
export const KPI_FIELDS = [
  'outreach',
  'followup',
  'replies',
  'demos',
  'closes',
  'lead_sheet',
] as const;
export type KpiField = (typeof KPI_FIELDS)[number];

// Sheet a new member starts with; every part of it is editable per user.
export const DEFAULT_PLAN: {
  label: string;
  field: KpiField;
  dailyTarget: string;
  monthlyTarget: number;
  weight: number;
}[] = [
  {
    label: 'Outbound cold calls — new diagnostic centres',
    field: 'outreach',
    dailyTarget: '20–25',
    monthlyTarget: 500,
    weight: 20,
  },
  {
    label: 'Follow-up calls — interested centres',
    field: 'followup',
    dailyTarget: '10–15',
    monthlyTarget: 300,
    weight: 15,
  },
  {
    label: 'Software demo / meeting confirmed',
    field: 'demos',
    dailyTarget: '—',
    monthlyTarget: 18,
    weight: 25,
  },
  {
    label: 'Sales closing — DiagnosticPro',
    field: 'closes',
    dailyTarget: '—',
    monthlyTarget: 4,
    weight: 30,
  },
  {
    label: 'Call report, lead tracker update & call quality',
    field: 'lead_sheet',
    dailyTarget: 'Every day',
    monthlyTarget: KPI_WORKING_DAYS,
    weight: 10,
  },
];

type KpiUser = { id: number; name: string; role: string; avatarColor?: string };

interface MetricRow {
  id: number;
  label: string;
  field: KpiField;
  daily_target: string;
  monthly_target: number;
  weight: number;
  position: number;
}

function localDateString(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isValidMonth(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function isValidDate(value: unknown): value is string {
  return (
    typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)
  );
}

function currentMonth(): string {
  return localDateString(new Date()).slice(0, 7);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function readMetrics(userId: number): MetricRow[] {
  return db
    .prepare(
      `SELECT id, label, field, daily_target, monthly_target, weight, position
         FROM kpi_metrics WHERE user_id = ? ORDER BY position, id`
    )
    .all(userId) as unknown as MetricRow[];
}

function seedDefault(userId: number) {
  const insert = db.prepare(
    `INSERT INTO kpi_metrics (user_id, position, label, field, daily_target, monthly_target, weight)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  DEFAULT_PLAN.forEach((metric, index) =>
    insert.run(
      userId,
      index,
      metric.label,
      metric.field,
      metric.dailyTarget,
      metric.monthlyTarget,
      metric.weight
    )
  );
}

// A member's own sheet; a brand-new member starts from the default plan.
function metricsFor(userId: number): MetricRow[] {
  const rows = readMetrics(userId);
  if (rows.length > 0) return rows;
  seedDefault(userId);
  return readMetrics(userId);
}

function achievements(updates: any[]): Record<KpiField, number> {
  const totals: Record<KpiField, number> = {
    outreach: 0,
    followup: 0,
    replies: 0,
    demos: 0,
    closes: 0,
    lead_sheet: 0,
  };
  for (const row of updates) {
    totals.outreach += Number(row.outreach) || 0;
    totals.followup += Number(row.followup) || 0;
    totals.replies += Number(row.replies) || 0;
    totals.demos += Number(row.demos) || 0;
    totals.closes += Number(row.closes) || 0;
    if (Number(row.lead_sheet) === 1) totals.lead_sheet += 1;
  }
  return totals;
}

function scoreWith(metrics: MetricRow[], updates: any[]) {
  const totals = achievements(updates);
  const rows = metrics.map((metric) => {
    const achieved = totals[metric.field] || 0;
    const target = Number(metric.monthly_target) || 0;
    const ratio = target > 0 ? Math.min(achieved / target, 1) : 0;
    const weight = Number(metric.weight) || 0;
    return {
      id: metric.id,
      label: metric.label,
      field: metric.field,
      dailyTarget: metric.daily_target,
      monthlyTarget: target,
      weight,
      achieved,
      percent: Math.round(ratio * 100),
      earned: round1(weight * ratio),
    };
  });
  const score = round1(rows.reduce((sum, row) => sum + row.earned, 0));
  const maxScore = rows.reduce((sum, row) => sum + row.weight, 0);
  return { metrics: rows, score, maxScore };
}

function monthUpdates(userId: number, month: string) {
  return db
    .prepare(
      `SELECT id, work_date, outreach, followup, replies, demos, closes, closes_detail, lead_sheet, note
         FROM kpi_updates WHERE user_id = ? AND substr(work_date, 1, 7) = ?
        ORDER BY work_date DESC`
    )
    .all(userId, month) as any[];
}

function shapeUpdate(row: any) {
  return {
    id: row.id,
    workDate: row.work_date,
    outreach: Number(row.outreach) || 0,
    followup: Number(row.followup) || 0,
    replies: Number(row.replies) || 0,
    demos: Number(row.demos) || 0,
    closes: Number(row.closes) || 0,
    closesDetail: row.closes_detail || '',
    leadSheet: Number(row.lead_sheet) === 1,
    note: row.note || '',
  };
}

export function registerKpiRoutes(
  app: express.Express,
  getCurrentUser: (req: express.Request) => KpiUser | null
) {
  // Scores for every active member in one month (each with their own sheet).
  const monthScores = (month: string) => {
    const updates = db
      .prepare(
        `SELECT user_id, work_date, outreach, followup, replies, demos, closes, lead_sheet
           FROM kpi_updates WHERE substr(work_date, 1, 7) = ?`
      )
      .all(month) as any[];

    const byUser = new Map<number, any[]>();
    for (const row of updates) {
      const list = byUser.get(Number(row.user_id)) || [];
      list.push(row);
      byUser.set(Number(row.user_id), list);
    }

    const members = db.prepare('SELECT id FROM users WHERE active = 1').all() as any[];
    const result = new Map<
      number,
      { score: number; maxScore: number; daysReported: number; lastLogDate: string | null }
    >();

    for (const member of members) {
      const userId = Number(member.id);
      const rows = byUser.get(userId) || [];
      const { score, maxScore } = scoreWith(metricsFor(userId), rows);
      const lastLogDate = rows.reduce(
        (latest, row) => (row.work_date > latest ? row.work_date : latest),
        ''
      );
      result.set(userId, { score, maxScore, daysReported: rows.length, lastLogDate: lastLogDate || null });
    }
    return result;
  };

  app.get('/api/kpi/summary', (req, res) => {
    const current = getCurrentUser(req);
    if (!current) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const month = isValidMonth(req.query.month) ? req.query.month : currentMonth();
    const wanted = Number(req.query.userId || current.id);
    const userId = Number.isInteger(wanted) && wanted > 0 ? wanted : current.id;
    if (userId !== current.id && current.role !== 'admin') {
      res.status(403).json({ error: 'You can only see your own KPI' });
      return;
    }

    const user = db
      .prepare('SELECT id, name, avatar_color, role FROM users WHERE id = ? AND active = 1')
      .get(userId) as { id: number; name: string; avatar_color: string } | undefined;
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const updates = monthUpdates(userId, month);
    const { metrics, score, maxScore } = scoreWith(metricsFor(userId), updates);
    const today = localDateString(new Date());
    const scores = monthScores(month);
    const rank = 1 + [...scores.values()].filter((s) => s.score > score).length;
    const activeUsers = db.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').get() as {
      n: number;
    };

    res.json({
      month,
      userId: user.id,
      name: user.name,
      avatarColor: user.avatar_color,
      score,
      maxScore,
      workingDays: KPI_WORKING_DAYS,
      metrics,
      // Which daily-update fields this member's own sheet uses.
      usedFields: [...new Set(metrics.map((metric) => metric.field))],
      daysReported: updates.length,
      today: updates.filter((row) => row.work_date === today).map(shapeUpdate)[0] || null,
      updates: updates.map(shapeUpdate),
      rank,
      teamSize: Number(activeUsers?.n) || 0,
    });
  });

  app.get('/api/kpi/team', (req, res) => {
    const current = getCurrentUser(req);
    if (!current) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const month = isValidMonth(req.query.month) ? req.query.month : currentMonth();
    const scores = monthScores(month);
    const users = db
      .prepare('SELECT id, name, role, avatar_color FROM users WHERE active = 1 ORDER BY name')
      .all() as any[];

    res.json(
      users
        .map((user) => {
          const found = scores.get(Number(user.id));
          return {
            userId: Number(user.id),
            name: user.name,
            role: user.role,
            avatarColor: user.avatar_color,
            score: found?.score || 0,
            maxScore: found?.maxScore || 100,
            daysReported: found?.daysReported || 0,
            lastLogDate: found?.lastLogDate || null,
          };
        })
        .sort((a, b) => b.score - a.score)
    );
  });

  // A member's own sheet (editable by an admin).
  app.get('/api/kpi/metrics', (req, res) => {
    const current = getCurrentUser(req);
    if (!current) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const wanted = Number(req.query.userId || current.id);
    const userId = Number.isInteger(wanted) && wanted > 0 ? wanted : current.id;
    if (userId !== current.id && current.role !== 'admin') {
      res.status(403).json({ error: 'You can only see your own KPI' });
      return;
    }

    const metrics = metricsFor(userId).map((metric) => ({
      id: metric.id,
      label: metric.label,
      field: metric.field,
      dailyTarget: metric.daily_target,
      monthlyTarget: Number(metric.monthly_target) || 0,
      weight: Number(metric.weight) || 0,
    }));
    res.json({
      userId,
      metrics,
      maxScore: metrics.reduce((sum, metric) => sum + metric.weight, 0),
    });
  });

  // Replace one member's whole sheet (admin only).
  app.put('/api/kpi/metrics/:userId', (req, res) => {
    const current = getCurrentUser(req);
    if (!current || current.role !== 'admin') {
      res.status(403).json({ error: 'Only Admin can change a KPI sheet' });
      return;
    }

    const userId = Number(req.params.userId);
    const user = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const incoming = Array.isArray(req.body?.metrics) ? req.body.metrics : null;
    if (!incoming || incoming.length === 0 || incoming.length > 12) {
      res.status(400).json({ error: 'Add between 1 and 12 metrics' });
      return;
    }

    const cleaned: {
      label: string;
      field: KpiField;
      dailyTarget: string;
      monthlyTarget: number;
      weight: number;
    }[] = [];

    for (const raw of incoming) {
      const label = String(raw?.label || '').trim().slice(0, 80);
      const field = String(raw?.field || '') as KpiField;
      const dailyTarget = String(raw?.dailyTarget || '—').trim().slice(0, 24) || '—';
      const monthlyTarget = Number(raw?.monthlyTarget);
      const weight = Number(raw?.weight);

      if (!label) {
        res.status(400).json({ error: 'Every metric needs a name' });
        return;
      }
      if (!KPI_FIELDS.includes(field)) {
        res.status(400).json({ error: `Unknown counter for “${label}”` });
        return;
      }
      if (!Number.isFinite(monthlyTarget) || monthlyTarget < 1 || monthlyTarget > 100000) {
        res.status(400).json({ error: 'Monthly target must be between 1 and 100000' });
        return;
      }
      if (!Number.isFinite(weight) || weight < 1 || weight > 100) {
        res.status(400).json({ error: 'Each weight must be between 1 and 100' });
        return;
      }
      cleaned.push({
        label,
        field,
        dailyTarget,
        monthlyTarget: Math.round(monthlyTarget),
        weight: Math.round(weight),
      });
    }

    db.prepare('DELETE FROM kpi_metrics WHERE user_id = ?').run(userId);
    const insert = db.prepare(
      `INSERT INTO kpi_metrics (user_id, position, label, field, daily_target, monthly_target, weight)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    cleaned.forEach((metric, index) =>
      insert.run(
        userId,
        index,
        metric.label,
        metric.field,
        metric.dailyTarget,
        metric.monthlyTarget,
        metric.weight
      )
    );

    res.json({
      success: true,
      userId,
      metrics: cleaned,
      maxScore: cleaned.reduce((sum, metric) => sum + metric.weight, 0),
    });
  });

  // Put a member back on the standard 100-point sheet.
  app.post('/api/kpi/metrics/:userId/reset', (req, res) => {
    const current = getCurrentUser(req);
    if (!current || current.role !== 'admin') {
      res.status(403).json({ error: 'Only Admin can change a KPI sheet' });
      return;
    }

    const userId = Number(req.params.userId);
    const user = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    db.prepare('DELETE FROM kpi_metrics WHERE user_id = ?').run(userId);
    seedDefault(userId);
    res.json({ success: true, userId });
  });

  // Save (or overwrite) one day's work update for the signed-in user.
  app.post('/api/kpi/update', (req, res) => {
    const current = getCurrentUser(req);
    if (!current) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const today = localDateString(new Date());
    const workDate = isValidDate(req.body?.workDate) ? req.body.workDate : today;
    if (workDate > today) {
      res.status(400).json({ error: 'You cannot log work for a future date' });
      return;
    }
    if (workDate < '2024-01-01') {
      res.status(400).json({ error: 'That date is too old' });
      return;
    }

    const values: Record<string, number> = {};
    for (const field of ['outreach', 'followup', 'replies', 'demos', 'closes'] as const) {
      const raw = Number(req.body?.[field] ?? 0);
      if (!Number.isFinite(raw) || raw < 0 || raw > 100000) {
        res.status(400).json({ error: `Invalid number for ${field}` });
        return;
      }
      values[field] = Math.round(raw);
    }

    const leadSheet = req.body?.leadSheet ? 1 : 0;
    const closesDetail = String(req.body?.closesDetail || '').slice(0, 500);
    const note = String(req.body?.note || '').slice(0, 1000);
    const allZero = ['outreach', 'followup', 'replies', 'demos', 'closes'].every(
      (field) => values[field] === 0
    );

    if (allZero && !leadSheet && !note.trim() && !closesDetail.trim()) {
      res.status(400).json({ error: 'Add at least one number, the lead sheet tick or a note' });
      return;
    }

    db.prepare(
      `INSERT INTO kpi_updates
         (user_id, work_date, outreach, followup, replies, demos, closes, closes_detail, lead_sheet, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, work_date) DO UPDATE SET
         outreach = excluded.outreach, followup = excluded.followup, replies = excluded.replies,
         demos = excluded.demos, closes = excluded.closes, closes_detail = excluded.closes_detail,
         lead_sheet = excluded.lead_sheet, note = excluded.note, updated_at = excluded.updated_at`
    ).run(
      current.id,
      workDate,
      values.outreach,
      values.followup,
      values.replies,
      values.demos,
      values.closes,
      closesDetail,
      leadSheet,
      note,
      new Date().toISOString()
    );

    const rows = monthUpdates(current.id, workDate.slice(0, 7));
    const { score, maxScore } = scoreWith(metricsFor(current.id), rows);
    res.json({ success: true, workDate, score, maxScore });
  });
}
