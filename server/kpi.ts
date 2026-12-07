import type express from 'express';
import { db } from './db.ts';

// One working month = 26 days; used by the "report & quality" metric.
export const KPI_WORKING_DAYS = 26;

// The fixed 100-point score sheet for the outreach team.
// earned = weight * min(achieved / monthlyTarget, 1)
export const KPI_PLAN = [
  {
    key: 'outreach',
    label: 'Outbound cold calls — new diagnostic centres',
    dailyTarget: '20–25',
    monthlyTarget: 500,
    weight: 20,
  },
  {
    key: 'followup',
    label: 'Follow-up calls — interested centres',
    dailyTarget: '10–15',
    monthlyTarget: 300,
    weight: 15,
  },
  {
    key: 'demos',
    label: 'Software demo / meeting confirmed',
    dailyTarget: '—',
    monthlyTarget: 18,
    weight: 25,
  },
  {
    key: 'closes',
    label: 'Sales closing — DiagnosticPro',
    dailyTarget: '—',
    monthlyTarget: 4,
    weight: 30,
  },
  {
    key: 'report',
    label: 'Call report, lead tracker update & call quality',
    dailyTarget: 'Every day',
    monthlyTarget: KPI_WORKING_DAYS,
    weight: 10,
  },
] as const;

export type KpiMetricKey = (typeof KPI_PLAN)[number]['key'];

const SCORE_FIELDS = ['outreach', 'followup', 'demos', 'closes'] as const;

type KpiUser = { id: number; name: string; role: string; avatarColor?: string };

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

function totalsOf(rows: any[]) {
  const totals: Record<string, number> = { outreach: 0, followup: 0, demos: 0, closes: 0, report: 0 };
  for (const row of rows) {
    totals.outreach += Number(row.outreach) || 0;
    totals.followup += Number(row.followup) || 0;
    totals.demos += Number(row.demos) || 0;
    totals.closes += Number(row.closes) || 0;
    if (Number(row.lead_sheet) === 1) totals.report += 1;
  }
  return totals;
}

function scoreOf(totals: Record<string, number>) {
  const metrics = KPI_PLAN.map((metric) => {
    const achieved = totals[metric.key] || 0;
    const ratio = metric.monthlyTarget > 0 ? Math.min(achieved / metric.monthlyTarget, 1) : 0;
    return {
      ...metric,
      achieved,
      percent: Math.round(ratio * 100),
      earned: round1(metric.weight * ratio),
    };
  });
  const score = round1(metrics.reduce((sum, m) => sum + m.earned, 0));
  return { metrics, score };
}

function monthRows(userId: number, month: string) {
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
  // Scores for every active member in one month (cheap: one grouped scan).
  const monthScores = (month: string) => {
    const rows = db
      .prepare(
        `SELECT user_id, work_date, outreach, followup, demos, closes, lead_sheet
           FROM kpi_updates WHERE substr(work_date, 1, 7) = ?`
      )
      .all(month) as any[];

    const byUser = new Map<number, any[]>();
    for (const row of rows) {
      const list = byUser.get(Number(row.user_id)) || [];
      list.push(row);
      byUser.set(Number(row.user_id), list);
    }

    return new Map(
      [...byUser.entries()].map(([userId, list]) => {
        const { score } = scoreOf(totalsOf(list));
        const lastLogDate = list.reduce(
          (latest, row) => (row.work_date > latest ? row.work_date : latest),
          ''
        );
        return [userId, { score, daysReported: list.length, lastLogDate: lastLogDate || null }];
      })
    );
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

    const rows = monthRows(userId, month);
    const { metrics, score } = scoreOf(totalsOf(rows));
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
      maxScore: KPI_PLAN.reduce((sum, m) => sum + m.weight, 0),
      workingDays: KPI_WORKING_DAYS,
      metrics,
      daysReported: rows.length,
      today: rows.filter((row) => row.work_date === today).map(shapeUpdate)[0] || null,
      updates: rows.map(shapeUpdate),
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
            daysReported: found?.daysReported || 0,
            lastLogDate: found?.lastLogDate || null,
          };
        })
        .sort((a, b) => b.score - a.score)
    );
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

    const values: number[] = [];
    for (const field of SCORE_FIELDS) {
      const raw = Number(req.body?.[field] ?? 0);
      if (!Number.isFinite(raw) || raw < 0 || raw > 100000) {
        res.status(400).json({ error: `Invalid number for ${field}` });
        return;
      }
      values.push(Math.round(raw));
    }

    const replies = Number(req.body?.replies ?? 0);
    if (!Number.isFinite(replies) || replies < 0 || replies > 100000) {
      res.status(400).json({ error: 'Invalid number for replies' });
      return;
    }

    const leadSheet = req.body?.leadSheet ? 1 : 0;
    const closesDetail = String(req.body?.closesDetail || '').slice(0, 500);
    const note = String(req.body?.note || '').slice(0, 1000);
    const allZero = values.every((v) => v === 0);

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
      values[0],
      values[1],
      Math.round(replies),
      values[2],
      values[3],
      closesDetail,
      leadSheet,
      note,
      new Date().toISOString()
    );

    const rows = monthRows(current.id, workDate.slice(0, 7));
    const { score } = scoreOf(totalsOf(rows));
    res.json({ success: true, workDate, score });
  });
}
