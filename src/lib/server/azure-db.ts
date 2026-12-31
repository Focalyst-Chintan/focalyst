import { Pool, types, type PoolConfig, type PoolClient } from 'pg';
import { getLevelFromXp } from '@/lib/xp/levels';

// Return PostgreSQL DATE (OID 1082) columns as exact "YYYY-MM-DD" strings
// instead of JS Date objects (which JSON-serialize to "YYYY-MM-DDT00:00:00.000Z"
// and shift/break string comparisons). Keep TIMESTAMP / TIMESTAMPTZ unchanged.
types.setTypeParser(types.builtins.DATE, (val: string) => val);

let pool: Pool | null = null;

export function parseAzureConnectionString(connStr: string): PoolConfig {
  // If the password contains unencoded special characters like '@' or '#'
  // (e.g. postgresql://focalystadmin:F0c@lyst#Db2026!x9Z@focalyst-db-prod-02...)
  // standard URL parsing splits at the first '@' causing hostname to become 'lyst'.
  // We use regex to robustly parse the last '@' as the delimiter before the host,
  // and decode percent-encoding only when valid %XX sequences are present.
  const regex = /^postgres(?:ql)?:\/\/([^:]+):(.*)@([^:/]+)(?::(\d+))?\/([^?]+)(?:\?(.*))?$/;
  const match = connStr.match(regex);
  if (match) {
    const [, user, rawPassword, host, port, database] = match;
    let password = rawPassword;
    if (/%[0-9A-Fa-f]{2}/.test(rawPassword)) {
      try {
        password = decodeURIComponent(rawPassword);
      } catch {
        password = rawPassword;
      }
    }
    return {
      user,
      password,
      host,
      port: port ? parseInt(port, 10) : 5432,
      database,
    };
  }

  return { connectionString: connStr };
}

export function getAzurePool(): Pool | null {
  const connectionString = process.env.AZURE_POSTGRES_URL;
  if (!connectionString) {
    return null;
  }

  if (!pool) {
    const config = parseAzureConnectionString(connectionString);
    const caCert = process.env.AZURE_POSTGRES_CA_CERT;
    pool = new Pool({
      ...config,
      ssl: caCert
        ? { ca: caCert, rejectUnauthorized: true }
        : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    pool.on('error', (err) => {
      console.error('[azure-db] Unexpected idle client error:', err);
    });
  }

  return pool;
}

export async function withUserDb<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// ============================================================================
// Voice Notes
// ============================================================================

export interface VoiceNoteRecord {
  id: string;
  user_id: string;
  title: string;
  audio_blob_url: string | null;
  audio_url: string | null;
  duration_seconds: number;
  transcript: string | null;
  raw_transcript: string | null;
  summary: string | null;
  extracted_tasks: any;
  local_uri: string | null;
  created_at: string;
  updated_at: string;
}

export interface InsertVoiceNoteInput {
  id?: string;
  user_id: string;
  title?: string;
  audio_blob_url?: string | null;
  audio_url?: string | null;
  duration_seconds?: number;
  transcript?: string | null;
  raw_transcript?: string | null;
  summary?: string | null;
  extracted_tasks?: any;
  local_uri?: string | null;
  created_at?: string;
  updated_at?: string;
}

export async function insertVoiceNote(input: InsertVoiceNoteInput): Promise<VoiceNoteRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const query = `
    insert into public.voice_notes (
      id,
      user_id,
      title,
      audio_blob_url,
      audio_url,
      duration_seconds,
      transcript,
      raw_transcript,
      summary,
      extracted_tasks,
      local_uri,
      created_at,
      updated_at
    ) values (
      coalesce($1, gen_random_uuid()),
      $2,
      coalesce($3, 'Voice Note'),
      $4,
      coalesce($5, $4),
      coalesce($6, 0),
      $7,
      coalesce($8, $7),
      $9,
      coalesce($10, '[]'::jsonb),
      $11,
      coalesce($12, now()),
      coalesce($13, now())
    )
    on conflict (id) do update set
      title = excluded.title,
      audio_blob_url = coalesce(excluded.audio_blob_url, voice_notes.audio_blob_url),
      audio_url = coalesce(excluded.audio_url, voice_notes.audio_url),
      duration_seconds = excluded.duration_seconds,
      transcript = excluded.transcript,
      raw_transcript = coalesce(excluded.raw_transcript, voice_notes.raw_transcript),
      summary = excluded.summary,
      extracted_tasks = excluded.extracted_tasks,
      local_uri = coalesce(excluded.local_uri, voice_notes.local_uri),
      updated_at = now()
    returning *;
  `;

  const values = [
    input.id || null,
    input.user_id,
    input.title || null,
    input.audio_blob_url || null,
    input.audio_url || null,
    input.duration_seconds || 0,
    input.transcript || null,
    input.raw_transcript || null,
    input.summary || null,
    input.extracted_tasks ? JSON.stringify(input.extracted_tasks) : null,
    input.local_uri || null,
    input.created_at || null,
    input.updated_at || null,
  ];

  const res = await p.query<VoiceNoteRecord>(query, values);
  return res.rows[0];
}

export async function getVoiceNotesByUser(
  userId: string,
  limit: number = 50
): Promise<VoiceNoteRecord[]> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<VoiceNoteRecord>(
    `select * from public.voice_notes
      where user_id = $1
      order by created_at desc
      limit $2`,
    [userId, limit]
  );
  return res.rows;
}

export async function getVoiceNoteById(
  id: string,
  userId: string
): Promise<VoiceNoteRecord | null> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<VoiceNoteRecord>(
    `select * from public.voice_notes
      where id = $1 and user_id = $2
      limit 1`,
    [id, userId]
  );
  return res.rows[0] || null;
}

export async function deleteVoiceNoteById(
  id: string,
  userId: string
): Promise<boolean> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query(
    `delete from public.voice_notes
      where id = $1 and user_id = $2`,
    [id, userId]
  );
  return (res.rowCount ?? 0) > 0;
}

// ============================================================================
// Focalyst AI: Chat Logs & Message Limits
// ============================================================================

export interface AiChatLogRecord {
  id: string;
  user_id: string;
  role: string;
  content: string;
  tab_context: string | null;
  tokens_used: number | null;
  created_at: string;
}

export interface InsertAiChatLogInput {
  id?: string;
  user_id: string;
  role: string;
  content: string;
  tab_context?: string | null;
  tokens_used?: number | null;
  created_at?: string;
}

export async function insertAiChatLog(input: InsertAiChatLogInput): Promise<AiChatLogRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<AiChatLogRecord>(
    `insert into public.ai_chat_logs (
      id, user_id, role, content, tab_context, tokens_used, created_at
    ) values (
      coalesce($1, gen_random_uuid()), $2, $3, $4, $5, $6, coalesce($7, now())
    ) returning *;`,
    [
      input.id || null,
      input.user_id,
      input.role,
      input.content,
      input.tab_context || null,
      input.tokens_used || null,
      input.created_at || null,
    ]
  );
  return res.rows[0];
}

export async function insertAiChatLogs(inputs: InsertAiChatLogInput[]): Promise<AiChatLogRecord[]> {
  const out: AiChatLogRecord[] = [];
  for (const input of inputs) {
    out.push(await insertAiChatLog(input));
  }
  return out;
}

export async function getTodayAiMessageCount(userId: string, startOfDayIso: string): Promise<number> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<{ count: string }>(
    `select count(*)::text as count
     from public.ai_chat_logs
     where user_id = $1 and role = 'user' and created_at >= $2`,
    [userId, startOfDayIso]
  );
  return parseInt(res.rows[0]?.count || '0', 10);
}

export async function incrementUserAiUsage(userId: string): Promise<void> {
  const p = getAzurePool();
  if (!p) return;

  await p.query(
    `insert into public.user_ai_usage (user_id, ai_message_count, last_message_date, updated_at)
     values ($1, 1, now(), now())
     on conflict (user_id) do update set
       ai_message_count = user_ai_usage.ai_message_count + 1,
       last_message_date = now(),
       updated_at = now()`,
    [userId]
  );
}

export async function getUserAiUsage(userId: string): Promise<{ ai_message_count: number; last_message_date: string } | null> {
  const p = getAzurePool();
  if (!p) return null;

  const res = await p.query<{ ai_message_count: number; last_message_date: string }>(
    `select ai_message_count, last_message_date from public.user_ai_usage where user_id = $1`,
    [userId]
  );
  return res.rows[0] || null;
}

// ============================================================================
// MCP: Model Context Protocol Server Credits & Ledger
// ============================================================================

export interface McpCreditAccountRecord {
  user_id: string;
  balance: number;
  anchor_at: string;
  period_start: string;
  period_end: string;
  last_bonus_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface McpConfigRecord {
  id: boolean;
  monthly_credits: number;
  daily_bonus: number;
  calls_per_minute: number;
}

export interface McpToolCostRecord {
  tool: string;
  label: string;
  cost: number;
  is_write: boolean;
  sort: number;
}

export interface McpLedgerRecord {
  id: string;
  user_id: string;
  kind: string;
  tool: string | null;
  client_id: string | null;
  delta: number;
  status: string;
  error_code: string | null;
  balance_after: number;
  created_at: string;
  finished_at: string | null;
}

export interface McpConnectionRecord {
  id: string;
  user_id: string;
  client_id: string;
  client_name: string | null;
  allow_writes: boolean;
  connected_at: string;
  last_used_at: string | null;
  call_count: number;
  revoked_at: string | null;
  client_host: string | null;
  created_at: string;
}

export async function getMcpConfig(): Promise<McpConfigRecord> {
  const p = getAzurePool();
  if (!p) return { id: true, monthly_credits: 500, daily_bonus: 10, calls_per_minute: 30 };

  const res = await p.query<McpConfigRecord>(`select * from public.mcp_config limit 1`);
  return res.rows[0] || { id: true, monthly_credits: 500, daily_bonus: 10, calls_per_minute: 30 };
}

export async function getMcpToolCosts(): Promise<McpToolCostRecord[]> {
  const p = getAzurePool();
  if (!p) return [];

  const res = await p.query<McpToolCostRecord>(`select * from public.mcp_tool_costs order by sort asc`);
  return res.rows;
}

export async function getMcpCreditAccount(userId: string): Promise<McpCreditAccountRecord | null> {
  const p = getAzurePool();
  if (!p) return null;

  const res = await p.query<McpCreditAccountRecord>(
    `select * from public.mcp_credit_accounts where user_id = $1 limit 1`,
    [userId]
  );
  return res.rows[0] || null;
}

export async function ensureMcpCreditAccount(userId: string, defaultBalance = 500): Promise<McpCreditAccountRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<McpCreditAccountRecord>(
    `insert into public.mcp_credit_accounts (
      user_id, balance, anchor_at, period_start, period_end, created_at, updated_at
    ) values (
      $1, $2, now(), now(), now() + interval '30 days', now(), now()
    )
    on conflict (user_id) do update set
      updated_at = now()
    returning *;`,
    [userId, defaultBalance]
  );
  return res.rows[0];
}

export async function logMcpCreditTransaction(input: {
  id?: string;
  user_id: string;
  kind: string;
  tool?: string | null;
  client_id?: string | null;
  delta: number;
  status?: string;
  error_code?: string | null;
  balance_after: number;
  finished_at?: string | null;
}): Promise<McpLedgerRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<McpLedgerRecord>(
    `insert into public.mcp_credit_ledger (
      id, user_id, kind, tool, client_id, delta, status, error_code, balance_after, created_at, finished_at
    ) values (
      coalesce($1, gen_random_uuid()), $2, $3, $4, $5, $6, coalesce($7, 'success'), $8, $9, now(), $10
    ) returning *;`,
    [
      input.id || null,
      input.user_id,
      input.kind,
      input.tool || null,
      input.client_id || null,
      input.delta,
      input.status || 'success',
      input.error_code || null,
      input.balance_after,
      input.finished_at || null,
    ]
  );
  return res.rows[0];
}

export async function claimDailyMcpBonus(
  userId: string,
  claimDay: string,
  bonusAmount = 10
): Promise<{ granted: boolean; amount: number; balance: number }> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  // Check if claimed already today
  const existing = await p.query(
    `select 1 from public.mcp_daily_bonus_claims where user_id = $1 and claim_day = $2`,
    [userId, claimDay]
  );
  if (existing.rowCount && existing.rowCount > 0) {
    const acct = await getMcpCreditAccount(userId);
    return { granted: false, amount: 0, balance: acct?.balance ?? 500 };
  }

  // Insert claim
  await p.query(
    `insert into public.mcp_daily_bonus_claims (user_id, claim_day, claimed_at)
     values ($1, $2, now())
     on conflict do nothing`,
    [userId, claimDay]
  );

  // Update account
  const updatedAcctRes = await p.query<McpCreditAccountRecord>(
    `insert into public.mcp_credit_accounts (user_id, balance, last_bonus_date, updated_at)
     values ($1, 500 + $2, $3, now())
     on conflict (user_id) do update set
       balance = mcp_credit_accounts.balance + $2,
       last_bonus_date = $3,
       updated_at = now()
     returning *;`,
    [userId, bonusAmount, claimDay]
  );
  const newBalance = updatedAcctRes.rows[0]?.balance ?? 510;

  // Log in ledger
  await logMcpCreditTransaction({
    user_id: userId,
    kind: 'bonus',
    delta: bonusAmount,
    status: 'success',
    balance_after: newBalance,
  });

  return { granted: true, amount: bonusAmount, balance: newBalance };
}

export async function getMcpCreditSummary(userId: string, isPro: boolean) {
  const p = getAzurePool();
  const cfg = await getMcpConfig();
  if (!p) {
    return {
      has_account: false,
      is_pro: isPro,
      balance: 500,
      monthly_credits: cfg.monthly_credits,
      daily_bonus: cfg.daily_bonus,
    };
  }

  const acct = await getMcpCreditAccount(userId);
  const todayStr = new Date().toISOString().split('T')[0];

  const bonusRes = await p.query(
    `select 1 from public.mcp_daily_bonus_claims where user_id = $1 and claim_day = $2`,
    [userId, todayStr]
  );
  const bonusClaimedToday = (bonusRes.rowCount ?? 0) > 0;

  return {
    has_account: !!acct,
    is_pro: isPro,
    balance: acct?.balance ?? cfg.monthly_credits,
    monthly_credits: cfg.monthly_credits,
    daily_bonus: cfg.daily_bonus,
    period_start: acct?.period_start ?? null,
    period_end: acct?.period_end ?? null,
    bonus_claimed_today: bonusClaimedToday,
  };
}

export async function getMcpActivity(userId: string, limit = 50): Promise<McpLedgerRecord[]> {
  const p = getAzurePool();
  if (!p) return [];

  const res = await p.query<McpLedgerRecord>(
    `select * from public.mcp_credit_ledger
     where user_id = $1
     order by created_at desc
     limit $2`,
    [userId, limit]
  );
  return res.rows;
}

export async function getMcpConnections(userId: string): Promise<McpConnectionRecord[]> {
  const p = getAzurePool();
  if (!p) return [];

  const res = await p.query<McpConnectionRecord>(
    `select * from public.mcp_connections
     where user_id = $1
     order by connected_at desc`,
    [userId]
  );
  return res.rows;
}

export async function upsertMcpConnection(input: {
  user_id: string;
  client_id: string;
  client_name?: string | null;
  allow_writes?: boolean;
  client_host?: string | null;
}): Promise<McpConnectionRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<McpConnectionRecord>(
    `insert into public.mcp_connections (
      user_id, client_id, client_name, allow_writes, client_host, connected_at, last_used_at, call_count
    ) values (
      $1, $2, $3, coalesce($4, false), $5, now(), now(), 1
    )
    on conflict (user_id, client_id) do update set
      client_name = coalesce(excluded.client_name, mcp_connections.client_name),
      allow_writes = coalesce(excluded.allow_writes, mcp_connections.allow_writes),
      client_host = coalesce(excluded.client_host, mcp_connections.client_host),
      last_used_at = now(),
      call_count = mcp_connections.call_count + 1
    returning *;`,
    [input.user_id, input.client_id, input.client_name || null, input.allow_writes ?? false, input.client_host || null]
  );
  return res.rows[0];
}

// ============================================================================
// App Blocking: Distraction Unblock Count & Reason Logs
// ============================================================================

export interface BlockingSessionRecord {
  id: string;
  user_id: string;
  local_session_id: string | null;
  pomodoro_session_id: string | null;
  kind: string;
  level: string;
  started_at: string;
  ended_at: string | null;
  planned_sets: number | null;
  completed_sets: number | null;
  ended_early: boolean;
  attempts_count: number;
  unlocks_count: number;
  emergency_used: boolean;
  interrupted: boolean;
  platform: string | null;
  created_at: string;
}

export interface BlockingEventRecord {
  id: number;
  session_id: string;
  user_id: string;
  type: string;
  app_label: string | null;
  app_key: string | null;
  minute_into_block: number | null;
  reason: string | null;
  unlock_minutes: number | null;
  at: string;
  created_at: string;
}

export interface BlockingSettingsRecord {
  user_id: string;
  level: string | null;
  unblock_on_breaks: boolean | null;
  notify_lock_unlock: boolean | null;
  android_blocklist: string[] | null;
  android_allowlist: string[] | null;
  updated_at: string;
}

export async function insertBlockingSession(session: {
  id?: string;
  user_id: string;
  local_session_id?: string | null;
  pomodoro_session_id?: string | null;
  kind: string;
  level: string;
  started_at: string;
  ended_at?: string | null;
  planned_sets?: number | null;
  completed_sets?: number | null;
  ended_early?: boolean;
  attempts_count?: number;
  unlocks_count?: number;
  emergency_used?: boolean;
  interrupted?: boolean;
  platform?: string | null;
}): Promise<BlockingSessionRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<BlockingSessionRecord>(
    `insert into public.blocking_sessions (
      id, user_id, local_session_id, pomodoro_session_id, kind, level,
      started_at, ended_at, planned_sets, completed_sets, ended_early,
      attempts_count, unlocks_count, emergency_used, interrupted, platform, created_at
    ) values (
      coalesce($1, gen_random_uuid()), $2, $3, $4, $5, $6,
      $7, $8, $9, $10, coalesce($11, false),
      coalesce($12, 0), coalesce($13, 0), coalesce($14, false), coalesce($15, false), $16, coalesce($7, now())
    )
    on conflict (id) do update set
      ended_at = excluded.ended_at,
      completed_sets = excluded.completed_sets,
      ended_early = excluded.ended_early,
      attempts_count = excluded.attempts_count,
      unlocks_count = excluded.unlocks_count,
      emergency_used = excluded.emergency_used,
      interrupted = excluded.interrupted
    returning *;`,
    [
      session.id || null,
      session.user_id,
      session.local_session_id || null,
      session.pomodoro_session_id || null,
      session.kind,
      session.level,
      session.started_at,
      session.ended_at || null,
      session.planned_sets || null,
      session.completed_sets || null,
      session.ended_early ?? false,
      session.attempts_count ?? 0,
      session.unlocks_count ?? 0,
      session.emergency_used ?? false,
      session.interrupted ?? false,
      session.platform || null,
    ]
  );
  return res.rows[0];
}

export async function insertBlockingEvents(
  events: Array<{
    session_id: string;
    user_id: string;
    type: string;
    app_label?: string | null;
    app_key?: string | null;
    minute_into_block?: number | null;
    reason?: string | null;
    unlock_minutes?: number | null;
    at: string;
  }>
): Promise<void> {
  const p = getAzurePool();
  if (!p || events.length === 0) return;

  for (const e of events) {
    await p.query(
      `insert into public.blocking_events (
        session_id, user_id, type, app_label, app_key, minute_into_block, reason, unlock_minutes, at, created_at
      ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
      [
        e.session_id,
        e.user_id,
        e.type,
        e.app_label || null,
        e.app_key || null,
        e.minute_into_block || null,
        e.reason || null,
        e.unlock_minutes || null,
        e.at,
      ]
    );
  }
}

export async function getBlockingSessions(userId: string, limit = 100): Promise<BlockingSessionRecord[]> {
  const p = getAzurePool();
  if (!p) return [];

  const res = await p.query<BlockingSessionRecord>(
    `select * from public.blocking_sessions
     where user_id = $1
     order by started_at desc
     limit $2`,
    [userId, limit]
  );
  return res.rows;
}

export async function getBlockingEvents(userId: string, limit = 200): Promise<BlockingEventRecord[]> {
  const p = getAzurePool();
  if (!p) return [];

  const res = await p.query<BlockingEventRecord>(
    `select * from public.blocking_events
     where user_id = $1
     order by at desc
     limit $2`,
    [userId, limit]
  );
  return res.rows;
}

export async function upsertBlockingSettings(settings: {
  user_id: string;
  level?: string | null;
  unblock_on_breaks?: boolean | null;
  notify_lock_unlock?: boolean | null;
  android_blocklist?: string[] | null;
  android_allowlist?: string[] | null;
}): Promise<BlockingSettingsRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<BlockingSettingsRecord>(
    `insert into public.blocking_settings (
      user_id, level, unblock_on_breaks, notify_lock_unlock, android_blocklist, android_allowlist, updated_at
    ) values ($1, $2, $3, $4, $5, $6, now())
    on conflict (user_id) do update set
      level = excluded.level,
      unblock_on_breaks = excluded.unblock_on_breaks,
      notify_lock_unlock = excluded.notify_lock_unlock,
      android_blocklist = excluded.android_blocklist,
      android_allowlist = excluded.android_allowlist,
      updated_at = now()
    returning *;`,
    [
      settings.user_id,
      settings.level || null,
      settings.unblock_on_breaks ?? null,
      settings.notify_lock_unlock ?? null,
      settings.android_blocklist || null,
      settings.android_allowlist || null,
    ]
  );
  return res.rows[0];
}

export async function getBlockingSettings(userId: string): Promise<BlockingSettingsRecord | null> {
  const p = getAzurePool();
  if (!p) return null;

  const res = await p.query<BlockingSettingsRecord>(
    `select * from public.blocking_settings where user_id = $1 limit 1`,
    [userId]
  );
  return res.rows[0] || null;
}

// ============================================================================
// Insights: Daily Focus Activity, Weekly Reports & Onboarding Profiles
// ============================================================================

export interface DailyFocusActivityRecord {
  id: string;
  user_id: string;
  date: string;
  focus_time_minutes: number;
  break_time_minutes: number;
  created_at: string;
  updated_at: string;
}

export interface WeeklyReportRecord {
  id: string;
  user_id: string;
  start_date: string;
  end_date: string;
  score: number;
  focus_time: string;
  tasks_completed: number;
  habit_consistency: string;
  week_summary_text: string;
  catalyst_insights: any;
  seen_by_user: boolean;
  created_at: string;
}

export interface OnboardingProfileRecord {
  user_id: string;
  version: number;
  platform: string;
  acquisition_source: string | null;
  life_stage: string | null;
  distractions: any;
  distracting_apps: any;
  daily_phone_hours: number | null;
  focus_drift_minutes: number | null;
  best_focus_time: string | null;
  daily_focus_goal_minutes: number | null;
  reminder_time: string | null;
  notifications_allowed: boolean;
  blocking_set_up: boolean;
  starter_habits: any;
  pending_countdown: any;
  report: any;
  answers: any;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export async function upsertDailyFocusActivity(activity: {
  id?: string;
  user_id: string;
  date: string;
  focus_time_minutes?: number;
  break_time_minutes?: number;
}): Promise<DailyFocusActivityRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<DailyFocusActivityRecord>(
    `insert into public.daily_focus_activity (
      id, user_id, date, focus_time_minutes, break_time_minutes, created_at, updated_at
    ) values (
      coalesce($1, gen_random_uuid()), $2, $3, coalesce($4, 0), coalesce($5, 0), now(), now()
    )
    on conflict (user_id, date) do update set
      focus_time_minutes = excluded.focus_time_minutes,
      break_time_minutes = excluded.break_time_minutes,
      updated_at = now()
    returning *;`,
    [
      activity.id || null,
      activity.user_id,
      activity.date,
      activity.focus_time_minutes ?? 0,
      activity.break_time_minutes ?? 0,
    ]
  );
  return res.rows[0];
}

export async function getDailyFocusActivity(
  userId: string,
  startDate?: string,
  endDate?: string
): Promise<DailyFocusActivityRecord[]> {
  const p = getAzurePool();
  if (!p) return [];

  if (startDate && endDate) {
    const res = await p.query<DailyFocusActivityRecord>(
      `select * from public.daily_focus_activity
       where user_id = $1 and date >= $2 and date <= $3
       order by date desc`,
      [userId, startDate, endDate]
    );
    return res.rows;
  }

  const res = await p.query<DailyFocusActivityRecord>(
    `select * from public.daily_focus_activity
     where user_id = $1
     order by date desc
     limit 30`,
    [userId]
  );
  return res.rows;
}

export async function getWeeklyReport(
  userId: string,
  startDateIso: string,
  endDateIso: string
): Promise<WeeklyReportRecord | null> {
  const p = getAzurePool();
  if (!p) return null;

  const res = await p.query<WeeklyReportRecord>(
    `select * from public.reports
     where user_id = $1 and start_date = $2 and end_date = $3
     limit 1`,
    [userId, startDateIso, endDateIso]
  );
  return res.rows[0] || null;
}

export async function upsertWeeklyReport(report: {
  id?: string;
  user_id: string;
  start_date: string;
  end_date: string;
  score: number;
  focus_time: string;
  tasks_completed: number;
  habit_consistency: string;
  week_summary_text: string;
  catalyst_insights: any;
  seen_by_user?: boolean;
}): Promise<WeeklyReportRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<WeeklyReportRecord>(
    `insert into public.reports (
      id, user_id, start_date, end_date, score, focus_time, tasks_completed,
      habit_consistency, week_summary_text, catalyst_insights, seen_by_user, created_at
    ) values (
      coalesce($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10, coalesce($11, false), now()
    )
    on conflict (user_id, start_date, end_date) do update set
      score = excluded.score,
      focus_time = excluded.focus_time,
      tasks_completed = excluded.tasks_completed,
      habit_consistency = excluded.habit_consistency,
      week_summary_text = excluded.week_summary_text,
      catalyst_insights = excluded.catalyst_insights,
      seen_by_user = excluded.seen_by_user
    returning *;`,
    [
      report.id || null,
      report.user_id,
      report.start_date,
      report.end_date,
      report.score,
      report.focus_time,
      report.tasks_completed,
      report.habit_consistency,
      report.week_summary_text,
      JSON.stringify(report.catalyst_insights || {}),
      report.seen_by_user ?? false,
    ]
  );
  return res.rows[0];
}

export async function getReportsByUser(userId: string, limit = 20): Promise<WeeklyReportRecord[]> {
  const p = getAzurePool();
  if (!p) return [];

  const res = await p.query<WeeklyReportRecord>(
    `select * from public.reports
     where user_id = $1
     order by start_date desc
     limit $2`,
    [userId, limit]
  );
  return res.rows;
}

export async function upsertOnboardingProfile(profile: {
  user_id: string;
  version?: number;
  platform?: string;
  acquisition_source?: string | null;
  life_stage?: string | null;
  distractions?: any;
  distracting_apps?: any;
  daily_phone_hours?: number | null;
  focus_drift_minutes?: number | null;
  best_focus_time?: string | null;
  daily_focus_goal_minutes?: number | null;
  reminder_time?: string | null;
  notifications_allowed?: boolean;
  blocking_set_up?: boolean;
  starter_habits?: any;
  pending_countdown?: any;
  report?: any;
  answers?: any;
  completed_at?: string | null;
}): Promise<OnboardingProfileRecord> {
  const p = getAzurePool();
  if (!p) throw new Error('AZURE_POSTGRES_URL is not configured');

  const res = await p.query<OnboardingProfileRecord>(
    `insert into public.onboarding_profiles (
      user_id, version, platform, acquisition_source, life_stage,
      distractions, distracting_apps, daily_phone_hours, focus_drift_minutes,
      best_focus_time, daily_focus_goal_minutes, reminder_time,
      notifications_allowed, blocking_set_up, starter_habits, pending_countdown,
      report, answers, completed_at, created_at, updated_at
    ) values (
      $1, coalesce($2, 2), coalesce($3, 'web'), $4, $5,
      $6, $7, $8, $9,
      $10, $11, $12,
      coalesce($13, false), coalesce($14, false), $15, $16,
      $17, $18, $19, now(), now()
    )
    on conflict (user_id) do update set
      version = excluded.version,
      platform = excluded.platform,
      acquisition_source = excluded.acquisition_source,
      life_stage = excluded.life_stage,
      distractions = excluded.distractions,
      distracting_apps = excluded.distracting_apps,
      daily_phone_hours = excluded.daily_phone_hours,
      focus_drift_minutes = excluded.focus_drift_minutes,
      best_focus_time = excluded.best_focus_time,
      daily_focus_goal_minutes = excluded.daily_focus_goal_minutes,
      reminder_time = excluded.reminder_time,
      notifications_allowed = excluded.notifications_allowed,
      blocking_set_up = excluded.blocking_set_up,
      starter_habits = excluded.starter_habits,
      pending_countdown = excluded.pending_countdown,
      report = excluded.report,
      answers = excluded.answers,
      completed_at = excluded.completed_at,
      updated_at = now()
    returning *;`,
    [
      profile.user_id,
      profile.version ?? 2,
      profile.platform || 'web',
      profile.acquisition_source || null,
      profile.life_stage || null,
      profile.distractions ? JSON.stringify(profile.distractions) : '[]',
      profile.distracting_apps ? JSON.stringify(profile.distracting_apps) : '[]',
      profile.daily_phone_hours ?? null,
      profile.focus_drift_minutes ?? null,
      profile.best_focus_time || null,
      profile.daily_focus_goal_minutes ?? null,
      profile.reminder_time || null,
      profile.notifications_allowed ?? false,
      profile.blocking_set_up ?? false,
      profile.starter_habits ? JSON.stringify(profile.starter_habits) : '[]',
      profile.pending_countdown ? JSON.stringify(profile.pending_countdown) : null,
      profile.report ? JSON.stringify(profile.report) : null,
      profile.answers ? JSON.stringify(profile.answers) : null,
      profile.completed_at || null,
    ]
  );
  return res.rows[0];
}

export async function getOnboardingProfile(userId: string): Promise<OnboardingProfileRecord | null> {
  const p = getAzurePool();
  if (!p) return null;

  const res = await p.query<OnboardingProfileRecord>(
    `select * from public.onboarding_profiles where user_id = $1 limit 1`,
    [userId]
  );
  return res.rows[0] || null;
}

export async function deleteUserDataFromAzure(userId: string): Promise<void> {
  const p = getAzurePool();
  if (!p) return;

  const tables = [
    'blocking_events',
    'blocking_sessions',
    'blocking_settings',
    'mcp_credit_ledger',
    'mcp_daily_bonus_claims',
    'mcp_connections',
    'mcp_credit_accounts',
    'ai_chat_logs',
    'user_ai_usage',
    'reports',
    'daily_focus_activity',
    'onboarding_profiles',
    'voice_notes',
    'xp_logs',
    'notes',
    'countdowns',
    'reminders',
    'pomodoro_sessions',
    'subtasks',
    'tasks',
    'habit_logs',
    'habit_group_members',
    'habits',
    'habit_groups',
    'users',
  ];

  for (const table of tables) {
    try {
      if (table === 'users') {
        await p.query(`delete from public.users where id = $1`, [userId]);
      } else if (table === 'habit_groups') {
        await p.query(`delete from public.habit_groups where created_by = $1`, [userId]);
      } else {
        await p.query(`delete from public.${table} where user_id = $1`, [userId]);
      }
    } catch (err: any) {
      console.warn(`[azure-db:delete] Failed to delete from ${table}:`, err?.message);
    }
  }
}

export class AzureOwnershipError extends Error {
  readonly status: number;
  constructor(message = 'Resource not found or access denied', status = 403) {
    super(message);
    this.name = 'AzureOwnershipError';
    this.status = status;
  }
}

// ============================================================================
// Core App Tables: Tasks, Habits, Habit Groups, Reminders, Sessions, Countdowns, Notes, Profile, XP
// ============================================================================

export interface TaskRecord {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  due_time: string | null;
  priority: string;
  is_flagged: boolean;
  is_completed: boolean;
  completed_at: string | null;
  reminder_time: string | null;
  tags: string[] | null;
  created_at: string;
  updated_at: string;
  position: number;
  start_time: string | null;
  end_time: string | null;
}

export interface HabitRecord {
  id: string;
  user_id: string;
  name: string;
  icon: string | null;
  frequency: string;
  custom_days: number[] | null;
  reminder_time: string | null;
  current_streak: number;
  longest_streak: number;
  is_active: boolean;
  position: number;
  created_at: string;
  updated_at: string;
  color: string;
  start_date: string | null;
  end_date: string | null;
  duration_minutes: number;
}

export interface HabitLogRecord {
  id: string;
  habit_id: string;
  user_id: string;
  completed_date: string;
  created_at: string;
}

export interface HabitGroupRecord {
  id: string;
  name: string;
  invite_code: string;
  created_by: string | null;
  max_members: number;
  created_at: string;
}

export interface HabitGroupMemberRecord {
  id: string;
  group_id: string;
  user_id: string;
  habit_id: string | null;
  joined_at: string;
}

export interface ReminderRecord {
  id: string;
  user_id: string;
  title: string;
  all_day: boolean;
  start_time: string;
  end_time: string | null;
  repeat: string;
  created_at: string;
  day: string | null;
  reminder_date: string | null;
  repeat_mode: string;
  custom_frequency: string | null;
  custom_every: number | null;
  custom_unit: string | null;
  timezone: string;
  is_active: boolean;
  updated_at: string;
  color: string;
  tag: string;
  is_completed: boolean;
  is_starred: boolean;
  description: string | null;
}

export interface PomodoroSessionRecord {
  id: string;
  user_id: string;
  task_id: string | null;
  focus_minutes: number;
  break_minutes: number;
  sets_planned: number;
  sets_completed: number;
  was_completed: boolean;
  started_at: string | null;
  completed_at: string;
  created_at: string;
}

export interface CountdownRecord {
  id: string;
  user_id: string;
  event_name: string;
  target_date: string;
  icon: string | null;
  color: string;
  is_active: boolean;
  created_at: string;
}

export interface NoteRecord {
  id: string;
  user_id: string;
  title: string;
  content: string | null;
  content_text: string | null;
  tags: string[] | null;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
  is_favourite: boolean;
  is_favorite: boolean;
  is_pinned?: boolean | null;
  folder: string | null;
  note_type: string;
  transcript: string | null;
  duration_seconds: number;
  source: string | null;
  type: string | null;
  audio_url: string | null;
}

export interface UserProfileRecord {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  profile_type: string | null;
  plan: string;
  plan_expires_at: string | null;
  onboarding_done: boolean;
  created_at: string;
  updated_at: string;
  ai_message_count: number;
  last_message_date: string | null;
  total_xp: number;
  current_level: number;
  current_title: string;
  expo_push_token: string | null;
  task_reminders_enabled: boolean;
  habit_reminders_enabled: boolean;
  pomodoro_alerts_enabled: boolean;
  timezone: string | null;
  ai_voice_count: number;
  last_voice_date: string | null;
  billing_provider: string | null;
  polar_customer_id: string | null;
  newsletter_batch: number | null;
  last_newsletter_sent_at: string | null;
  deleted_at: string | null;
}

export interface XpLogRecord {
  id: string;
  user_id: string;
  amount: number;
  source: string;
  created_at: string;
  idempotency_key: string | null;
}

// ----------------------------------------------------------------------------
// Tasks
// ----------------------------------------------------------------------------

export async function getTasksByUser(
  userId: string,
  options: {
    isCompleted?: boolean;
    dueFrom?: string;
    dueTo?: string;
    priority?: string;
    limit?: number;
  } = {}
): Promise<TaskRecord[]> {
  return withUserDb(userId, async (client) => {
    let sql = 'select * from public.tasks where user_id = $1';
    const params: any[] = [userId];
    let idx = 2;

    if (options.isCompleted !== undefined) {
      sql += ` and is_completed = $${idx++}`;
      params.push(options.isCompleted);
    }
    if (options.dueFrom) {
      sql += ` and due_date >= $${idx++}`;
      params.push(options.dueFrom);
    }
    if (options.dueTo) {
      sql += ` and due_date <= $${idx++}`;
      params.push(options.dueTo);
    }
    if (options.priority) {
      sql += ` and priority = $${idx++}`;
      params.push(options.priority);
    }

    if (options.isCompleted) {
      sql += ' order by completed_at desc nulls last';
    } else {
      sql += ' order by due_date asc nulls last, created_at desc';
    }

    if (options.limit) {
      sql += ` limit $${idx++}`;
      params.push(options.limit);
    }

    const res = await client.query<TaskRecord>(sql, params);
    return res.rows;
  });
}

export async function upsertTask(
  userId: string,
  task: Partial<TaskRecord> & { title: string }
): Promise<TaskRecord> {
  return withUserDb(userId, async (client) => {
    const id = task.id || crypto.randomUUID();
    const isCompleted = task.is_completed ?? false;
    const completedAt = isCompleted ? (task.completed_at || new Date().toISOString()) : null;

    const res = await client.query<TaskRecord>(
      `insert into public.tasks (
        id, user_id, title, description, due_date, due_time, priority,
        is_flagged, is_completed, completed_at, reminder_time, tags,
        created_at, updated_at, position, start_time, end_time
      ) values (
        $1, $2, $3, $4, $5, $6, coalesce($7, 'medium'),
        coalesce($8, false), $9, $10, $11, $12,
        coalesce($13, now()), now(), coalesce($14, 0), $15, $16
      )
      on conflict (id) do update set
        title = excluded.title,
        description = excluded.description,
        due_date = excluded.due_date,
        due_time = excluded.due_time,
        priority = excluded.priority,
        is_flagged = excluded.is_flagged,
        is_completed = excluded.is_completed,
        completed_at = excluded.completed_at,
        reminder_time = excluded.reminder_time,
        tags = excluded.tags,
        updated_at = now(),
        position = excluded.position,
        start_time = excluded.start_time,
        end_time = excluded.end_time
      where public.tasks.user_id = excluded.user_id
      returning *`,
      [
        id,
        userId,
        task.title,
        task.description ?? null,
        task.due_date ?? null,
        task.due_time ?? null,
        task.priority ?? 'medium',
        task.is_flagged ?? false,
        isCompleted,
        completedAt,
        task.reminder_time ?? null,
        task.tags ?? null,
        task.created_at ?? null,
        task.position ?? 0,
        task.start_time ?? null,
        task.end_time ?? null,
      ]
    );
    if (!res.rows[0]) {
      throw new AzureOwnershipError('Task not found or access denied');
    }
    return res.rows[0];
  });
}

export async function patchTask(
  userId: string,
  taskId: string,
  updates: Partial<TaskRecord>
): Promise<TaskRecord | null> {
  const ALLOWED = new Set([
    'title',
    'description',
    'due_date',
    'due_time',
    'priority',
    'is_flagged',
    'is_completed',
    'completed_at',
    'reminder_time',
    'tags',
    'position',
    'start_time',
    'end_time',
  ]);
  return withUserDb(userId, async (client) => {
    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;
    for (const [k, v] of Object.entries(updates)) {
      if (!ALLOWED.has(k) || v === undefined) continue;
      fields.push(`${k} = $${idx++}`);
      values.push(v);
    }
    if (fields.length === 0) {
      const r = await client.query<TaskRecord>('select * from public.tasks where id = $1 and user_id = $2 limit 1', [
        taskId,
        userId,
      ]);
      return r.rows[0] || null;
    }
    fields.push('updated_at = now()');
    values.push(taskId, userId);
    const res = await client.query<TaskRecord>(
      `update public.tasks set ${fields.join(', ')} where id = $${idx} and user_id = $${idx + 1} returning *`,
      values
    );
    return res.rows[0] || null;
  });
}

export async function deleteTask(userId: string, taskId: string): Promise<boolean> {
  return withUserDb(userId, async (client) => {
    const res = await client.query(`delete from public.tasks where id = $1 and user_id = $2`, [taskId, userId]);
    return (res.rowCount ?? 0) > 0;
  });
}

export async function updateTaskCompletion(
  userId: string,
  taskId: string,
  isCompleted: boolean
): Promise<TaskRecord | null> {
  return withUserDb(userId, async (client) => {
    const completedAt = isCompleted ? new Date().toISOString() : null;
    const res = await client.query<TaskRecord>(
      `update public.tasks
       set is_completed = $1, completed_at = $2, updated_at = now()
       where id = $3 and user_id = $4
       returning *`,
      [isCompleted, completedAt, taskId, userId]
    );
    return res.rows[0] || null;
  });
}

// ----------------------------------------------------------------------------
// Habits & Habit Logs
// ----------------------------------------------------------------------------

export async function getHabitsByUser(userId: string, activeOnly = false): Promise<HabitRecord[]> {
  return withUserDb(userId, async (client) => {
    let sql = 'select * from public.habits where user_id = $1';
    const params: any[] = [userId];
    if (activeOnly) {
      sql += ' and is_active = true';
    }
    sql += ' order by position asc, created_at asc';
    const res = await client.query<HabitRecord>(sql, params);
    return res.rows;
  });
}

export async function upsertHabit(
  userId: string,
  habit: Partial<HabitRecord> & { name: string }
): Promise<HabitRecord> {
  return withUserDb(userId, async (client) => {
    const id = habit.id || crypto.randomUUID();
    const res = await client.query<HabitRecord>(
      `insert into public.habits (
        id, user_id, name, icon, frequency, custom_days, reminder_time,
        current_streak, longest_streak, is_active, position, created_at,
        updated_at, color, start_date, end_date, duration_minutes
      ) values (
        $1, $2, $3, $4, coalesce($5, 'daily'), $6, $7,
        coalesce($8, 0), coalesce($9, 0), coalesce($10, true), coalesce($11, 0), coalesce($12, now()),
        now(), coalesce($13, '#3B82F6'), $14, $15, coalesce($16, 30)
      )
      on conflict (id) do update set
        name = excluded.name,
        icon = excluded.icon,
        frequency = excluded.frequency,
        custom_days = excluded.custom_days,
        reminder_time = excluded.reminder_time,
        current_streak = excluded.current_streak,
        longest_streak = excluded.longest_streak,
        is_active = excluded.is_active,
        position = excluded.position,
        updated_at = now(),
        color = excluded.color,
        start_date = excluded.start_date,
        end_date = excluded.end_date,
        duration_minutes = excluded.duration_minutes
      where public.habits.user_id = excluded.user_id
      returning *`,
      [
        id,
        userId,
        habit.name,
        habit.icon ?? null,
        habit.frequency ?? 'daily',
        habit.custom_days ?? null,
        habit.reminder_time ?? null,
        habit.current_streak ?? 0,
        habit.longest_streak ?? 0,
        habit.is_active ?? true,
        habit.position ?? 0,
        habit.created_at ?? null,
        habit.color ?? '#3B82F6',
        habit.start_date ?? null,
        habit.end_date ?? null,
        habit.duration_minutes ?? 30,
      ]
    );
    if (!res.rows[0]) {
      throw new AzureOwnershipError('Habit not found or access denied');
    }
    return res.rows[0];
  });
}

export async function patchHabit(
  userId: string,
  habitId: string,
  updates: Partial<HabitRecord>
): Promise<HabitRecord | null> {
  const ALLOWED = new Set([
    'name',
    'icon',
    'frequency',
    'custom_days',
    'reminder_time',
    'current_streak',
    'longest_streak',
    'is_active',
    'position',
    'color',
    'start_date',
    'end_date',
    'duration_minutes',
  ]);
  return withUserDb(userId, async (client) => {
    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;
    for (const [k, v] of Object.entries(updates)) {
      if (!ALLOWED.has(k) || v === undefined) continue;
      fields.push(`${k} = $${idx++}`);
      values.push(v);
    }
    if (fields.length === 0) {
      const r = await client.query<HabitRecord>('select * from public.habits where id = $1 and user_id = $2 limit 1', [
        habitId,
        userId,
      ]);
      return r.rows[0] || null;
    }
    fields.push('updated_at = now()');
    values.push(habitId, userId);
    const res = await client.query<HabitRecord>(
      `update public.habits set ${fields.join(', ')} where id = $${idx} and user_id = $${idx + 1} returning *`,
      values
    );
    return res.rows[0] || null;
  });
}

export async function deleteHabit(userId: string, habitId: string): Promise<boolean> {
  return withUserDb(userId, async (client) => {
    await client.query('delete from public.habit_logs where habit_id = $1 and user_id = $2', [habitId, userId]);
    const res = await client.query('delete from public.habits where id = $1 and user_id = $2', [habitId, userId]);
    return (res.rowCount ?? 0) > 0;
  });
}

async function recomputeHabitStreaks(
  client: PoolClient,
  habitId: string,
  userId: string
): Promise<{ currentStreak: number; longestStreak: number }> {
  const logsRes = await client.query<{ completed_date: string }>(
    `select to_char(completed_date, 'YYYY-MM-DD') as completed_date
     from public.habit_logs
     where habit_id = $1 and user_id = $2
     order by completed_date desc`,
    [habitId, userId]
  );
  const dates = Array.from(new Set(logsRes.rows.map((r) => r.completed_date).filter(Boolean))).sort().reverse();
  if (dates.length === 0) return { currentStreak: 0, longestStreak: 0 };

  const toDayNum = (ymd: string) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
  };

  let longest = 1;
  let run = 1;
  for (let i = 1; i < dates.length; i++) {
    if (toDayNum(dates[i - 1]) - toDayNum(dates[i]) === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  let current = 1;
  for (let i = 1; i < dates.length; i++) {
    if (toDayNum(dates[i - 1]) - toDayNum(dates[i]) === 1) {
      current += 1;
    } else {
      break;
    }
  }
  return { currentStreak: current, longestStreak: longest };
}

export async function logHabit(
  userId: string,
  habitId: string,
  completedDate?: string,
  streakUpdates?: { current_streak?: number; longest_streak?: number }
): Promise<{ log: HabitLogRecord; habit: HabitRecord }> {
  return withUserDb(userId, async (client) => {
    const owned = await client.query<HabitRecord>(
      'select * from public.habits where id = $1 and user_id = $2 limit 1',
      [habitId, userId]
    );
    if (!owned.rows[0]) {
      throw new AzureOwnershipError('Habit not found or access denied');
    }

    if (completedDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(completedDate)) {
      throw new Error('completed_date must be in YYYY-MM-DD format');
    }

    const date = completedDate || new Date().toISOString().slice(0, 10);
    const id = crypto.randomUUID();
    const res = await client.query<HabitLogRecord>(
      `insert into public.habit_logs (id, habit_id, user_id, completed_date, created_at)
       values ($1, $2, $3, $4, now())
       on conflict (habit_id, completed_date) do nothing
       returning *`,
      [id, habitId, userId, date]
    );

    let logRow = res.rows[0];
    if (!logRow) {
      const existing = await client.query<HabitLogRecord>(
        `select * from public.habit_logs
         where habit_id = $1 and user_id = $2 and completed_date = $3
         limit 1`,
        [habitId, userId, date]
      );
      if (!existing.rows[0]) {
        throw new AzureOwnershipError('Habit log could not be verified');
      }
      logRow = existing.rows[0];
    }

    let nextStreak = streakUpdates?.current_streak;
    let nextLongest = streakUpdates?.longest_streak;
    if (nextStreak === undefined || nextLongest === undefined) {
      const computed = await recomputeHabitStreaks(client, habitId, userId);
      if (nextStreak === undefined) nextStreak = computed.currentStreak;
      if (nextLongest === undefined) {
        nextLongest = Math.max(owned.rows[0].longest_streak || 0, computed.longestStreak);
      }
    }

    const habitRes = await client.query<HabitRecord>(
      `update public.habits
       set current_streak = $1,
           longest_streak = greatest(coalesce(longest_streak, 0), $2),
           updated_at = now()
       where id = $3 and user_id = $4
       returning *`,
      [nextStreak, nextLongest, habitId, userId]
    );

    return { log: logRow, habit: habitRes.rows[0] || owned.rows[0] };
  });
}

export async function deleteHabitLog(
  userId: string,
  habitId: string,
  completedDate: string,
  streakUpdates?: { current_streak?: number; longest_streak?: number }
): Promise<{ deleted: boolean; habit: HabitRecord | null }> {
  return withUserDb(userId, async (client) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(completedDate)) {
      throw new Error('completed_date must be in YYYY-MM-DD format');
    }

    const res = await client.query(
      `delete from public.habit_logs where habit_id = $1 and user_id = $2 and completed_date = $3`,
      [habitId, userId, completedDate]
    );
    const deleted = (res.rowCount ?? 0) > 0;

    let nextStreak = streakUpdates?.current_streak;
    let nextLongest = streakUpdates?.longest_streak;
    if (nextStreak === undefined || nextLongest === undefined) {
      const computed = await recomputeHabitStreaks(client, habitId, userId);
      if (nextStreak === undefined) nextStreak = computed.currentStreak;
      if (nextLongest === undefined) nextLongest = computed.longestStreak;
    }

    const habitRes = await client.query<HabitRecord>(
      `update public.habits
       set current_streak = $1,
           longest_streak = $2,
           updated_at = now()
       where id = $3 and user_id = $4
       returning *`,
      [nextStreak, nextLongest, habitId, userId]
    );

    return { deleted, habit: habitRes.rows[0] || null };
  });
}

export async function getHabitLogsByUser(
  userId: string,
  sinceDate?: string,
  habitIds?: string[]
): Promise<HabitLogRecord[]> {
  return withUserDb(userId, async (client) => {
    let sql = 'select * from public.habit_logs where user_id = $1';
    const params: any[] = [userId];
    let idx = 2;
    if (sinceDate) {
      sql += ` and completed_date >= $${idx++}`;
      params.push(sinceDate);
    }
    if (habitIds && habitIds.length > 0) {
      sql += ` and habit_id = any($${idx++})`;
      params.push(habitIds);
    }
    sql += ' order by completed_date desc';
    const res = await client.query<HabitLogRecord>(sql, params);
    return res.rows;
  });
}

// ----------------------------------------------------------------------------
// Habit Groups
// ----------------------------------------------------------------------------

export async function getHabitGroupsByUser(userId: string): Promise<any[]> {
  return withUserDb(userId, async (client) => {
    const res = await client.query(
      `select g.*, gm.habit_id, gm.joined_at, coalesce(h.current_streak, 0) as member_streak
       from public.habit_groups g
       join public.habit_group_members gm on g.id = gm.group_id
       left join public.habits h on gm.habit_id = h.id
       where gm.user_id = $1
       order by g.created_at desc`,
      [userId]
    );
    return res.rows;
  });
}

export async function getHabitGroupLeaderboard(userId: string): Promise<{
  in_group: boolean;
  group_id?: string;
  invite_code?: string;
  members: Array<{
    user_id: string;
    full_name: string | null;
    email: string | null;
    habit_id: string | null;
    habit_name: string | null;
    current_streak: number;
    frequency: string | null;
    custom_days: number[] | null;
    completed_dates: string[];
  }>;
}> {
  return withUserDb(userId, async (client) => {
    const myMembership = await client.query<{ group_id: string; invite_code: string | null }>(
      `select gm.group_id, g.invite_code
       from public.habit_group_members gm
       join public.habit_groups g on g.id = gm.group_id
       where gm.user_id = $1
       limit 1`,
      [userId]
    );
    if (!myMembership.rows[0]) {
      return { in_group: false, members: [] };
    }

    const { group_id: groupId, invite_code: inviteCode } = myMembership.rows[0];
    const membersRes = await client.query<{
      user_id: string;
      full_name: string | null;
      email: string | null;
      habit_id: string | null;
      habit_name: string | null;
      current_streak: number | null;
      frequency: string | null;
      custom_days: number[] | null;
    }>(
      `select gm.user_id, u.full_name, u.email, gm.habit_id,
              h.name as habit_name, h.current_streak, h.frequency, h.custom_days
       from public.habit_group_members gm
       left join public.users u on u.id = gm.user_id
       left join public.habits h on h.id = gm.habit_id
       where gm.group_id = $1
       order by gm.joined_at asc`,
      [groupId]
    );

    const habitIds = membersRes.rows.map((m) => m.habit_id).filter((id): id is string => Boolean(id));
    const logsByHabit = new Map<string, string[]>();
    if (habitIds.length > 0) {
      const logsRes = await client.query<{ habit_id: string; completed_date: string }>(
        `select habit_id, to_char(completed_date, 'YYYY-MM-DD') as completed_date
         from public.habit_logs
         where habit_id = any($1::uuid[])`,
        [habitIds]
      );
      for (const row of logsRes.rows) {
        const list = logsByHabit.get(row.habit_id) || [];
        if (row.completed_date) list.push(row.completed_date);
        logsByHabit.set(row.habit_id, list);
      }
    }

    return {
      in_group: true,
      group_id: groupId,
      invite_code: inviteCode || undefined,
      members: membersRes.rows.map((m) => ({
        user_id: m.user_id,
        full_name: m.full_name,
        email: m.email,
        habit_id: m.habit_id,
        habit_name: m.habit_name,
        current_streak: m.current_streak ?? 0,
        frequency: m.frequency,
        custom_days: m.custom_days,
        completed_dates: m.habit_id ? logsByHabit.get(m.habit_id) || [] : [],
      })),
    };
  });
}

export async function getHabitGroupById(groupId: string, requestingUserId: string): Promise<any | null> {
  return withUserDb(requestingUserId, async (client) => {
    const accessRes = await client.query(
      `select 1
       from public.habit_groups g
       left join public.habit_group_members gm
         on gm.group_id = g.id and gm.user_id = $2
       where g.id = $1 and (g.created_by = $2 or gm.user_id is not null)
       limit 1`,
      [groupId, requestingUserId]
    );
    if (!accessRes.rows[0]) return null;

    const groupRes = await client.query('select * from public.habit_groups where id = $1 limit 1', [groupId]);
    if (!groupRes.rows[0]) return null;
    const membersRes = await client.query(
      `select gm.id, gm.group_id, gm.user_id, gm.habit_id, gm.joined_at, u.full_name, u.avatar_url
       from public.habit_group_members gm
       left join public.users u on gm.user_id = u.id
       where gm.group_id = $1
       order by gm.joined_at asc`,
      [groupId]
    );
    return {
      ...groupRes.rows[0],
      members: membersRes.rows,
    };
  });
}

export async function createHabitGroup(
  userId: string,
  name: string,
  maxMembers = 5,
  habitId?: string
): Promise<HabitGroupRecord> {
  return withUserDb(userId, async (client) => {
    const existingMember = await client.query<{ group_id: string }>(
      `select group_id from public.habit_group_members where user_id = $1 limit 1`,
      [userId]
    );
    if (existingMember.rows[0]?.group_id) {
      if (habitId) {
        await client.query(
          `update public.habit_group_members set habit_id = $1 where user_id = $2`,
          [habitId, userId]
        );
      }
      const existingGroup = await client.query<HabitGroupRecord>(
        `select * from public.habit_groups where id = $1 limit 1`,
        [existingMember.rows[0].group_id]
      );
      if (existingGroup.rows[0]) return existingGroup.rows[0];
    }

    const id = crypto.randomUUID();
    const inviteCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    const res = await client.query<HabitGroupRecord>(
      `insert into public.habit_groups (id, name, invite_code, created_by, max_members, created_at)
       values ($1, $2, $3, $4, $5, now())
       returning *`,
      [id, name, inviteCode, userId, maxMembers]
    );
    await client.query(
      `insert into public.habit_group_members (id, group_id, user_id, habit_id, joined_at)
       values ($1, $2, $3, $4, now())
       on conflict (user_id) do update
         set group_id = excluded.group_id,
             habit_id = coalesce(excluded.habit_id, habit_group_members.habit_id),
             joined_at = now()`,
      [crypto.randomUUID(), id, userId, habitId ?? null]
    );
    return res.rows[0];
  });
}

export async function joinHabitGroup(
  userId: string,
  inviteCode: string,
  habitId?: string
): Promise<HabitGroupMemberRecord> {
  return withUserDb(userId, async (client) => {
    const groupRes = await client.query<HabitGroupRecord>(
      `select * from public.habit_groups where upper(invite_code) = upper($1) limit 1`,
      [inviteCode.trim()]
    );
    const group = groupRes.rows[0];
    if (!group) throw new Error('Habit group not found with that invite code');

    const countRes = await client.query('select count(*)::int as count from public.habit_group_members where group_id = $1', [group.id]);
    if (countRes.rows[0].count >= group.max_members) {
      throw new Error('Habit group is already full');
    }

    const memberId = crypto.randomUUID();
    const res = await client.query<HabitGroupMemberRecord>(
      `insert into public.habit_group_members (id, group_id, user_id, habit_id, joined_at)
       values ($1, $2, $3, $4, now())
       on conflict (user_id) do update set
         group_id = excluded.group_id,
         habit_id = coalesce(excluded.habit_id, habit_group_members.habit_id),
         joined_at = case
           when habit_group_members.group_id = excluded.group_id then habit_group_members.joined_at
           else now()
         end
       returning *`,
      [memberId, group.id, userId, habitId ?? null]
    );
    return res.rows[0];
  });
}

export async function leaveHabitGroup(userId: string, groupId?: string): Promise<boolean> {
  return withUserDb(userId, async (client) => {
    const res = groupId
      ? await client.query(
          `delete from public.habit_group_members where group_id = $1 and user_id = $2`,
          [groupId, userId]
        )
      : await client.query(
          `delete from public.habit_group_members where user_id = $1`,
          [userId]
        );
    return (res.rowCount ?? 0) > 0;
  });
}

// ----------------------------------------------------------------------------
// Reminders / Calendar
// ----------------------------------------------------------------------------

export async function getRemindersByUser(
  userId: string,
  options: { isCompleted?: boolean; fromDate?: string; toDate?: string; includeInactive?: boolean; limit?: number } = {}
): Promise<ReminderRecord[]> {
  return withUserDb(userId, async (client) => {
    let sql = 'select * from public.reminders where user_id = $1';
    const params: any[] = [userId];
    let idx = 2;

    if (!options.includeInactive) {
      sql += ' and coalesce(is_active, true) = true';
    }
    if (options.isCompleted !== undefined) {
      sql += ` and coalesce(is_completed, false) = $${idx++}`;
      params.push(options.isCompleted);
    }
    if (options.fromDate) {
      sql += ` and coalesce(reminder_date, nullif(day, '')::date) >= $${idx++}::date`;
      params.push(options.fromDate);
    }
    if (options.toDate) {
      sql += ` and coalesce(reminder_date, nullif(day, '')::date) <= $${idx++}::date`;
      params.push(options.toDate);
    }

    sql += " order by coalesce(day, to_char(reminder_date, 'YYYY-MM-DD')) asc nulls last, start_time asc nulls last";
    if (options.limit) {
      sql += ` limit $${idx++}`;
      params.push(options.limit);
    }

    const res = await client.query<ReminderRecord>(sql, params);
    return res.rows;
  });
}

export async function upsertReminder(
  userId: string,
  reminder: Partial<ReminderRecord> & { title: string }
): Promise<ReminderRecord> {
  return withUserDb(userId, async (client) => {
    const id = reminder.id || crypto.randomUUID();
    const dayStr = reminder.day ?? (reminder.reminder_date ? String(reminder.reminder_date).slice(0, 10) : null);
    const reminderDate = reminder.reminder_date ?? dayStr;
    const repeatVal = reminder.repeat ?? reminder.repeat_mode ?? 'Never';
    const repeatModeVal = reminder.repeat_mode ?? repeatVal;
    const customFreq = reminder.custom_frequency ?? reminder.custom_unit ?? null;
    const customUnit = reminder.custom_unit ?? reminder.custom_frequency ?? null;

    const res = await client.query<ReminderRecord>(
      `insert into public.reminders (
        id, user_id, title, all_day, start_time, end_time, repeat,
        created_at, day, reminder_date, repeat_mode, custom_frequency,
        custom_every, custom_unit, timezone, is_active, updated_at,
        color, tag, is_completed, is_starred, description
      ) values (
        $1, $2, $3, coalesce($4, false), coalesce($5, '08:00 AM'), $6, coalesce($7, 'Never'),
        coalesce($8, now()), $9, $10::date, coalesce($11, 'Never'), $12,
        $13, $14, coalesce($15, 'Asia/Kolkata'), coalesce($16, true), now(),
        coalesce($17, '#2B6BFF'), coalesce($18, 'Personal'), coalesce($19, false), coalesce($20, false), $21
      )
      on conflict (id) do update set
        title = excluded.title,
        all_day = excluded.all_day,
        start_time = excluded.start_time,
        end_time = excluded.end_time,
        repeat = excluded.repeat,
        day = excluded.day,
        reminder_date = excluded.reminder_date,
        repeat_mode = excluded.repeat_mode,
        custom_frequency = excluded.custom_frequency,
        custom_every = excluded.custom_every,
        custom_unit = excluded.custom_unit,
        timezone = excluded.timezone,
        is_active = excluded.is_active,
        updated_at = now(),
        color = excluded.color,
        tag = excluded.tag,
        is_completed = excluded.is_completed,
        is_starred = excluded.is_starred,
        description = excluded.description
      where public.reminders.user_id = excluded.user_id
      returning *`,
      [
        id,
        userId,
        reminder.title,
        reminder.all_day ?? false,
        reminder.start_time ?? '08:00 AM',
        reminder.end_time ?? null,
        repeatVal,
        reminder.created_at ?? null,
        dayStr,
        reminderDate,
        repeatModeVal,
        customFreq,
        reminder.custom_every ?? null,
        customUnit,
        reminder.timezone ?? 'Asia/Kolkata',
        reminder.is_active ?? true,
        reminder.color ?? '#2B6BFF',
        reminder.tag ?? 'Personal',
        reminder.is_completed ?? false,
        reminder.is_starred ?? false,
        reminder.description ?? null,
      ]
    );
    if (!res.rows[0]) {
      throw new AzureOwnershipError('Reminder not found or access denied');
    }
    return res.rows[0];
  });
}

export async function patchReminder(
  userId: string,
  reminderId: string,
  updates: Partial<ReminderRecord>
): Promise<ReminderRecord | null> {
  const ALLOWED = new Set([
    'title',
    'all_day',
    'start_time',
    'end_time',
    'repeat',
    'day',
    'reminder_date',
    'repeat_mode',
    'custom_frequency',
    'custom_every',
    'custom_unit',
    'timezone',
    'is_active',
    'color',
    'tag',
    'is_completed',
    'is_starred',
    'description',
  ]);
  return withUserDb(userId, async (client) => {
    const normalized: Record<string, any> = { ...updates };
    if (normalized.day !== undefined && normalized.reminder_date === undefined) {
      normalized.reminder_date = normalized.day;
    }
    if (normalized.repeat !== undefined && normalized.repeat_mode === undefined) {
      normalized.repeat_mode = normalized.repeat;
    }
    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;
    for (const [k, v] of Object.entries(normalized)) {
      if (!ALLOWED.has(k) || v === undefined) continue;
      fields.push(k === 'reminder_date' ? `${k} = $${idx++}::date` : `${k} = $${idx++}`);
      values.push(v);
    }
    if (fields.length === 0) {
      const r = await client.query<ReminderRecord>(
        'select * from public.reminders where id = $1 and user_id = $2 limit 1',
        [reminderId, userId]
      );
      return r.rows[0] || null;
    }
    fields.push('updated_at = now()');
    values.push(reminderId, userId);
    const res = await client.query<ReminderRecord>(
      `update public.reminders set ${fields.join(', ')} where id = $${idx} and user_id = $${idx + 1} returning *`,
      values
    );
    return res.rows[0] || null;
  });
}

export async function deleteReminder(userId: string, reminderId: string): Promise<boolean> {
  return withUserDb(userId, async (client) => {
    const res = await client.query('delete from public.reminders where id = $1 and user_id = $2', [reminderId, userId]);
    return (res.rowCount ?? 0) > 0;
  });
}

// ----------------------------------------------------------------------------
// Pomodoro Sessions
// ----------------------------------------------------------------------------

export async function getPomodoroSessionsByUser(
  userId: string,
  options: { gte?: string; lt?: string; limit?: number } = {}
): Promise<PomodoroSessionRecord[]> {
  return withUserDb(userId, async (client) => {
    let sql = 'select * from public.pomodoro_sessions where user_id = $1';
    const params: any[] = [userId];
    let idx = 2;

    if (options.gte) {
      sql += ` and started_at >= $${idx++}`;
      params.push(options.gte);
    }
    if (options.lt) {
      sql += ` and started_at < $${idx++}`;
      params.push(options.lt);
    }

    sql += ' order by started_at desc';
    if (options.limit) {
      sql += ` limit $${idx++}`;
      params.push(options.limit);
    }

    const res = await client.query<PomodoroSessionRecord>(sql, params);
    return res.rows;
  });
}

export async function insertPomodoroSession(
  userId: string,
  session: Partial<PomodoroSessionRecord> & {
    duration_minutes?: number;
    duration_seconds?: number;
    focus_minutes?: number;
    local_date?: string;
  }
): Promise<PomodoroSessionRecord> {
  return withUserDb(userId, async (client) => {
    const id = session.id || crypto.randomUUID();
    const focusMins = Math.max(
      0,
      Number(
        session.focus_minutes ??
          session.duration_minutes ??
          (session.duration_seconds !== undefined ? Math.round(Number(session.duration_seconds) / 60) : 25)
      ) || 0
    );
    const breakMins = Math.max(0, Number(session.break_minutes ?? 0) || 0);
    const startedAt = session.started_at || new Date().toISOString();
    const completedAt = session.completed_at || new Date().toISOString();

    let validTaskId: string | null = session.task_id ?? null;
    if (validTaskId) {
      try {
        const taskCheck = await client.query<{ id: string }>(
          'select id from public.tasks where id = $1 and user_id = $2 limit 1',
          [validTaskId, userId]
        );
        if (!taskCheck.rows[0]) {
          validTaskId = null;
        }
      } catch {
        validTaskId = null;
      }
    }

    const res = await client.query<PomodoroSessionRecord>(
      `insert into public.pomodoro_sessions (
        id, user_id, task_id, focus_minutes, break_minutes,
        sets_planned, sets_completed, was_completed, started_at, completed_at, created_at
      ) values (
        $1, $2, $3, $4, coalesce($5, 5),
        coalesce($6, 4), coalesce($7, 1), coalesce($8, true), $9, $10, coalesce($11, now())
      )
      on conflict (id) do update set
        task_id = excluded.task_id,
        focus_minutes = excluded.focus_minutes,
        break_minutes = excluded.break_minutes,
        sets_planned = excluded.sets_planned,
        sets_completed = excluded.sets_completed,
        was_completed = excluded.was_completed,
        started_at = excluded.started_at,
        completed_at = excluded.completed_at
      where public.pomodoro_sessions.user_id = excluded.user_id
      returning *`,
      [
        id,
        userId,
        validTaskId,
        focusMins,
        session.break_minutes ?? 5,
        session.sets_planned ?? 4,
        session.sets_completed ?? 1,
        session.was_completed ?? true,
        startedAt,
        completedAt,
        session.created_at ?? null,
      ]
    );
    if (!res.rows[0]) {
      throw new AzureOwnershipError('Session not found or access denied');
    }

    const focusDelta = focusMins > 0 ? focusMins : 0;
    const breakDelta = focusMins === 0 && breakMins > 0 ? breakMins : 0;
    if (focusDelta > 0 || breakDelta > 0) {
      const activityDate =
        session.local_date && /^\d{4}-\d{2}-\d{2}$/.test(session.local_date)
          ? session.local_date
          : String(completedAt).slice(0, 10);
      await client.query(
        `insert into public.daily_focus_activity (
          id, user_id, date, focus_time_minutes, break_time_minutes, created_at, updated_at
        ) values (
          gen_random_uuid(), $1, $2, $3, $4, now(), now()
        )
        on conflict (user_id, date) do update set
          focus_time_minutes = coalesce(public.daily_focus_activity.focus_time_minutes, 0) + excluded.focus_time_minutes,
          break_time_minutes = coalesce(public.daily_focus_activity.break_time_minutes, 0) + excluded.break_time_minutes,
          updated_at = now()`,
        [userId, activityDate, focusDelta, breakDelta]
      );
    }

    return res.rows[0];
  });
}

// ----------------------------------------------------------------------------
// Countdowns
// ----------------------------------------------------------------------------

export async function getCountdownsByUser(
  userId: string,
  activeOnly = false
): Promise<CountdownRecord[]> {
  return withUserDb(userId, async (client) => {
    let sql = `select id, user_id, event_name, to_char(target_date, 'YYYY-MM-DD') as target_date, icon, color, is_active, created_at from public.countdowns where user_id = $1`;
    const params: any[] = [userId];
    if (activeOnly) {
      sql += ' and is_active = true';
    }
    sql += ' order by target_date asc';
    const res = await client.query<CountdownRecord>(sql, params);
    return res.rows;
  });
}

export async function upsertCountdown(
  userId: string,
  countdown: Partial<CountdownRecord> & { event_name: string; target_date: string }
): Promise<CountdownRecord> {
  return withUserDb(userId, async (client) => {
    const id = countdown.id || crypto.randomUUID();
    const res = await client.query<CountdownRecord>(
      `insert into public.countdowns (
        id, user_id, event_name, target_date, icon,
        color, is_active, created_at
      ) values (
        $1, $2, $3, $4, $5,
        coalesce($6, '#FF751F'), coalesce($7, true), coalesce($8, now())
      )
      on conflict (id) do update set
        event_name = excluded.event_name,
        target_date = excluded.target_date,
        icon = excluded.icon,
        color = excluded.color,
        is_active = excluded.is_active
      where public.countdowns.user_id = excluded.user_id
      returning id, user_id, event_name, to_char(target_date, 'YYYY-MM-DD') as target_date, icon, color, is_active, created_at`,
      [
        id,
        userId,
        countdown.event_name,
        countdown.target_date,
        countdown.icon ?? null,
        countdown.color ?? '#FF751F',
        countdown.is_active ?? true,
        countdown.created_at ?? null,
      ]
    );
    if (!res.rows[0]) {
      throw new AzureOwnershipError('Countdown not found or access denied');
    }
    return res.rows[0];
  });
}

export async function deleteCountdown(userId: string, countdownId: string): Promise<boolean> {
  return withUserDb(userId, async (client) => {
    const res = await client.query('delete from public.countdowns where id = $1 and user_id = $2', [countdownId, userId]);
    return (res.rowCount ?? 0) > 0;
  });
}

// ----------------------------------------------------------------------------
// Notes
// ----------------------------------------------------------------------------

export async function getNotesByUser(
  userId: string,
  options: { isFavourite?: boolean; noteType?: string; folder?: string; search?: string; limit?: number } = {}
): Promise<NoteRecord[]> {
  return withUserDb(userId, async (client) => {
    let sql = 'select * from public.notes where user_id = $1 and coalesce(is_deleted, false) = false';
    const params: any[] = [userId];
    let idx = 2;

    if (options.isFavourite !== undefined) {
      sql += ` and (coalesce(is_favourite, false) = $${idx} or coalesce(is_favorite, false) = $${idx})`;
      params.push(options.isFavourite);
      idx++;
    }
    if (options.noteType) {
      sql += ` and note_type = $${idx++}`;
      params.push(options.noteType);
    }
    if (options.folder) {
      sql += ` and folder = $${idx++}`;
      params.push(options.folder);
    }
    if (options.search) {
      sql += ` and (title ilike $${idx} or content ilike $${idx} or content_text ilike $${idx} or transcript ilike $${idx})`;
      params.push(`%${options.search}%`);
      idx++;
    }

    sql += ' order by coalesce(is_favourite, false) desc, updated_at desc';
    if (options.limit) {
      sql += ` limit $${idx++}`;
      params.push(options.limit);
    }

    const res = await client.query<NoteRecord>(sql, params);
    return res.rows;
  });
}

export async function getNoteById(userId: string, noteId: string): Promise<NoteRecord | null> {
  return withUserDb(userId, async (client) => {
    const res = await client.query<NoteRecord>(
      'select * from public.notes where id = $1 and user_id = $2 and coalesce(is_deleted, false) = false limit 1',
      [noteId, userId]
    );
    return res.rows[0] || null;
  });
}

export async function upsertNote(
  userId: string,
  note: Partial<NoteRecord> & { title: string }
): Promise<NoteRecord> {
  return withUserDb(userId, async (client) => {
    const id = note.id || crypto.randomUUID();
    const fav = note.is_favourite ?? note.is_favorite ?? false;
    const pinned = note.is_pinned ?? false;
    const res = await client.query<NoteRecord>(
      `insert into public.notes (
        id, user_id, title, content, content_text, tags, is_deleted,
        created_at, updated_at, is_favourite, is_favorite, is_pinned, folder,
        note_type, transcript, duration_seconds, source, type, audio_url
      ) values (
        $1, $2, $3, $4, $5, $6, coalesce($7, false),
        coalesce($8, now()), now(), $9, $9, $10, $11,
        coalesce($12, 'text'), $13, coalesce($14, 0), coalesce($15, 'web'), coalesce($16, 'note'), $17
      )
      on conflict (id) do update set
        title = excluded.title,
        content = excluded.content,
        content_text = excluded.content_text,
        tags = excluded.tags,
        is_deleted = excluded.is_deleted,
        updated_at = now(),
        is_favourite = excluded.is_favourite,
        is_favorite = excluded.is_favorite,
        is_pinned = excluded.is_pinned,
        folder = excluded.folder,
        note_type = excluded.note_type,
        transcript = excluded.transcript,
        duration_seconds = excluded.duration_seconds,
        source = excluded.source,
        type = excluded.type,
        audio_url = excluded.audio_url
      where public.notes.user_id = excluded.user_id
      returning *`,
      [
        id,
        userId,
        note.title,
        note.content ?? null,
        note.content_text ?? null,
        note.tags ?? null,
        note.is_deleted ?? false,
        note.created_at ?? null,
        fav,
        pinned,
        note.folder ?? null,
        note.note_type ?? 'text',
        note.transcript ?? null,
        note.duration_seconds ?? 0,
        note.source ?? 'web',
        note.type ?? 'note',
        note.audio_url ?? null,
      ]
    );
    if (!res.rows[0]) {
      throw new AzureOwnershipError('Note not found or access denied');
    }
    return res.rows[0];
  });
}

export async function deleteNote(userId: string, noteId: string): Promise<boolean> {
  return withUserDb(userId, async (client) => {
    const res = await client.query('delete from public.notes where id = $1 and user_id = $2', [noteId, userId]);
    return (res.rowCount ?? 0) > 0;
  });
}

// ----------------------------------------------------------------------------
// User Profile
// ----------------------------------------------------------------------------

export async function getUserProfile(userId: string): Promise<UserProfileRecord | null> {
  const p = getAzurePool();
  if (!p) return null;
  const res = await p.query<UserProfileRecord>('select * from public.users where id = $1 limit 1', [userId]);
  return res.rows[0] || null;
}

const ALLOWED_PROFILE_FIELDS = new Set<keyof UserProfileRecord>([
  'full_name',
  'avatar_url',
  'profile_type',
  'onboarding_done',
  'expo_push_token',
  'task_reminders_enabled',
  'habit_reminders_enabled',
  'pomodoro_alerts_enabled',
  'timezone',
]);

export async function updateUserProfile(
  userId: string,
  updates: Partial<UserProfileRecord>
): Promise<UserProfileRecord | null> {
  return withUserDb(userId, async (client) => {
    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    for (const [key, val] of Object.entries(updates)) {
      if (!ALLOWED_PROFILE_FIELDS.has(key as keyof UserProfileRecord)) continue;
      fields.push(`${key} = $${idx++}`);
      values.push(val);
    }

    if (fields.length === 0) {
      const existing = await client.query<UserProfileRecord>('select * from public.users where id = $1', [userId]);
      return existing.rows[0] || null;
    }

    fields.push(`updated_at = now()`);
    values.push(userId);

    const sql = `update public.users set ${fields.join(', ')} where id = $${idx} returning *`;
    const res = await client.query<UserProfileRecord>(sql, values);
    return res.rows[0] || null;
  });
}

/** Server-only billing sync: mirrors verified subscription/plan state from billing webhooks into Azure users. */
export async function syncUserBillingToAzure(
  userId: string,
  billing: {
    plan: string;
    plan_expires_at?: string | null;
    billing_provider?: string | null;
    polar_customer_id?: string | null;
  }
): Promise<void> {
  const p = getAzurePool();
  if (!p) return;
  await p.query(
    `update public.users
     set plan = $1,
         plan_expires_at = $2,
         billing_provider = coalesce($3, billing_provider),
         polar_customer_id = coalesce($4, polar_customer_id),
         updated_at = now()
     where id = $5`,
    [
      billing.plan,
      billing.plan_expires_at ?? null,
      billing.billing_provider ?? null,
      billing.polar_customer_id ?? null,
      userId,
    ]
  );
}

export async function awardUserXp(
  userId: string,
  amount: number,
  source: string,
  idempotencyKey?: string
): Promise<{ total_xp: number; current_level: number }> {
  return withUserDb(userId, async (client) => {
    if (idempotencyKey) {
      const existing = await client.query('select id from public.xp_logs where idempotency_key = $1 limit 1', [idempotencyKey]);
      if (existing.rows.length > 0) {
        const u = await client.query<UserProfileRecord>('select total_xp, current_level from public.users where id = $1', [userId]);
        return { total_xp: u.rows[0]?.total_xp ?? 0, current_level: u.rows[0]?.current_level ?? 1 };
      }
    }

    await client.query(
      `insert into public.xp_logs (id, user_id, amount, source, created_at, idempotency_key)
       values ($1, $2, $3, $4, now(), $5)`,
      [crypto.randomUUID(), userId, amount, source, idempotencyKey ?? null]
    );

    const updateRes = await client.query<UserProfileRecord>(
      `update public.users
       set total_xp = coalesce(total_xp, 0) + $1,
           updated_at = now()
       where id = $2
       returning total_xp`,
      [amount, userId]
    );

    const newTotalXp = Number(updateRes.rows[0]?.total_xp ?? 0);
    const newLevel = getLevelFromXp(newTotalXp).level;
    await client.query(
      `update public.users set current_level = $1 where id = $2`,
      [newLevel, userId]
    );

    return {
      total_xp: newTotalXp,
      current_level: newLevel,
    };
  });
}

// ============================================================================
// Unified Insights Summary (Mobile + Web)
// ============================================================================

export interface InsightsDailyBucket {
  date: string;
  focus_time_minutes: number;
  break_time_minutes: number;
}

export interface InsightsHabitItem {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  current_streak: number;
  longest_streak: number;
  frequency: string | null;
  custom_days: number[] | null;
  position: number | null;
  total_days: number;
  this_week_days: number;
  last_week_days: number;
}

export interface InsightsSummaryResult {
  today: string;
  weekStart: string;
  weekEnd: string;
  monthStart: string;
  monthEnd: string;
  user: {
    plan: string;
    plan_expires_at: string | null;
    total_xp: number;
    current_level: number;
    current_title: string;
  };
  focus: {
    totalMinutes: number;
    totalHours: number;
    thisWeekMinutes: number;
    prevWeekMinutes: number;
    isoThisWeekMinutes: number;
    isoPrevWeekMinutes: number;
    dailyActivity: InsightsDailyBucket[];
  };
  tasks: {
    completed: number;
    total: number;
    todayCompleted: number;
    todayTotal: number;
    pendingCount: number;
    lastWeekCompleted: number;
    lastWeekTotal: number;
  };
  habits: {
    activeCount: number;
    weeklyCompleted: number;
    weeklyTotal: number;
    lastWeekCompleted: number;
    items: InsightsHabitItem[];
  };
}

function isValidYMD(val: unknown): val is string {
  if (typeof val !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function parseYMDToUtcMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d, 0, 0, 0, 0);
}

function formatUtcMsToYMD(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysToYMD(ymd: string, deltaDays: number): string {
  return formatUtcMsToYMD(parseYMDToUtcMs(ymd) + deltaDays * 86_400_000);
}

export async function getInsightsSummary(
  userId: string,
  options: {
    today?: string;
    weekStart?: string;
    monthStart?: string;
    tzOffsetMinutes?: number;
  } = {}
): Promise<InsightsSummaryResult> {
  const fallbackToday = new Date().toISOString().slice(0, 10);
  const today = isValidYMD(options.today) ? options.today : fallbackToday;
  const [todayYear, todayMonth] = today.split('-').map(Number);

  const todayUtcDate = new Date(parseYMDToUtcMs(today));
  const dayOfWeekSun0 = todayUtcDate.getUTCDay(); // 0 = Sun .. 6 = Sat
  const defaultSunWeekStart = addDaysToYMD(today, -dayOfWeekSun0);
  const weekStart = isValidYMD(options.weekStart) ? options.weekStart : defaultSunWeekStart;
  const weekEnd = addDaysToYMD(weekStart, 6);
  const prevWeekStart = addDaysToYMD(weekStart, -7);
  const prevWeekEnd = addDaysToYMD(weekStart, -1);

  // Monday-Sunday ISO week bounds (used by Web productivity trend & weekly comparisons)
  const diffToMon = dayOfWeekSun0 === 0 ? -6 : 1 - dayOfWeekSun0;
  const isoWeekStart = addDaysToYMD(today, diffToMon);
  const isoWeekEnd = addDaysToYMD(isoWeekStart, 6);
  const isoPrevWeekStart = addDaysToYMD(isoWeekStart, -7);
  const isoPrevWeekEnd = addDaysToYMD(isoWeekStart, -1);

  const defaultMonthStart = `${today.slice(0, 7)}-01`;
  const monthStart = isValidYMD(options.monthStart) ? options.monthStart : defaultMonthStart;
  const [mYear, mMonth] = monthStart.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(mYear || todayYear, mMonth || todayMonth, 0)).getUTCDate();
  const monthEnd = `${monthStart.slice(0, 7)}-${String(daysInMonth).padStart(2, '0')}`;

  const yearAgo = addDaysToYMD(today, -365);

  const rawTz = Number(options.tzOffsetMinutes);
  const tzOffsetMinutes =
    Number.isFinite(rawTz) && rawTz >= -840 && rawTz <= 840 ? Math.trunc(rawTz) : 0;

  const startOfTodayMs = parseYMDToUtcMs(today) + tzOffsetMinutes * 60_000;
  const startOfTodayIso = new Date(startOfTodayMs).toISOString();
  const endOfTodayIso = new Date(startOfTodayMs + 86_400_000 - 1).toISOString();

  const lastWeekStartIso = new Date(parseYMDToUtcMs(isoPrevWeekStart) + tzOffsetMinutes * 60_000).toISOString();
  const lastWeekEndIso = new Date(parseYMDToUtcMs(isoPrevWeekEnd) + tzOffsetMinutes * 60_000 + 86_400_000 - 1).toISOString();

  const earliestActivityDate = [monthStart, weekStart, prevWeekStart, isoPrevWeekStart].sort()[0];
  const latestActivityDate = [today, weekEnd, monthEnd, isoWeekEnd].sort().slice(-1)[0];

  return withUserDb(userId, async (client) => {
    const userRes = await client.query<{
      plan: string | null;
      plan_expires_at: string | null;
      total_xp: number | null;
      current_level: number | null;
      current_title: string | null;
    }>(
      `select plan, plan_expires_at, total_xp, current_level, current_title
       from public.users
       where id = $1
       limit 1`,
      [userId]
    );

    const focusTotalsRes = await client.query<{
      dfa_total_minutes: number;
      dfa_count: number;
      pomo_total_minutes: number;
    }>(
      `select
         coalesce((select sum(focus_time_minutes) from public.daily_focus_activity where user_id = $1), 0)::float8 as dfa_total_minutes,
         (select count(*)::int from public.daily_focus_activity where user_id = $1) as dfa_count,
         coalesce((
           select sum(coalesce(focus_minutes, 0) * case when coalesce(sets_completed, 0) > 0 then sets_completed else 1 end)
           from public.pomodoro_sessions
           where user_id = $1
         ), 0)::float8 as pomo_total_minutes`,
      [userId]
    );

    const dailyRes = await client.query<{
      date: string;
      focus_time_minutes: number;
      break_time_minutes: number;
    }>(
      `select
         to_char(date, 'YYYY-MM-DD') as date,
         coalesce(focus_time_minutes, 0)::float8 as focus_time_minutes,
         coalesce(break_time_minutes, 0)::float8 as break_time_minutes
       from public.daily_focus_activity
       where user_id = $1 and date >= $2::date and date <= $3::date
       order by date asc`,
      [userId, earliestActivityDate, latestActivityDate]
    );

    const tasksRes = await client.query<{
      all_total: number;
      all_completed: number;
      pending_count: number;
      completed_today_count: number;
      last_week_total: number;
      last_week_completed: number;
    }>(
      `select
         count(*)::int as all_total,
         count(*) filter (where coalesce(is_completed, false) = true)::int as all_completed,
         count(*) filter (where coalesce(is_completed, false) = false)::int as pending_count,
         count(*) filter (
           where coalesce(is_completed, false) = true
             and completed_at >= $2::timestamptz
             and completed_at <= $3::timestamptz
         )::int as completed_today_count,
         count(*) filter (
           where created_at >= $4::timestamptz
             and created_at <= $5::timestamptz
         )::int as last_week_total,
         count(*) filter (
           where created_at >= $4::timestamptz
             and created_at <= $5::timestamptz
             and coalesce(is_completed, false) = true
         )::int as last_week_completed
       from public.tasks
       where user_id = $1`,
      [userId, startOfTodayIso, endOfTodayIso, lastWeekStartIso, lastWeekEndIso]
    );

    const habitsRes = await client.query<{
      id: string;
      name: string;
      icon: string | null;
      color: string | null;
      current_streak: number;
      longest_streak: number;
      frequency: string | null;
      custom_days: number[] | null;
      position: number | null;
    }>(
      `select
         id,
         name,
         icon,
         color,
         coalesce(current_streak, 0)::int as current_streak,
         coalesce(longest_streak, 0)::int as longest_streak,
         frequency,
         custom_days,
         position
       from public.habits
       where user_id = $1 and coalesce(is_active, true) = true
       order by position asc nulls last, created_at asc`,
      [userId]
    );

    const habitLogsAggRes = await client.query<{
      habit_id: string;
      total_days: number;
      this_week_days: number;
      last_week_days: number;
    }>(
      `select
         habit_id,
         count(*)::int as total_days,
         count(*) filter (where completed_date >= $3::date and completed_date <= $4::date)::int as this_week_days,
         count(*) filter (where completed_date >= $5::date and completed_date <= $6::date)::int as last_week_days
       from public.habit_logs
       where user_id = $1 and completed_date >= $2::date
       group by habit_id`,
      [userId, yearAgo, weekStart, weekEnd, isoPrevWeekStart, isoPrevWeekEnd]
    );

    const uRow = userRes.rows[0];
    const totalXp = Number(uRow?.total_xp ?? 0);
    const derivedLevel = getLevelFromXp(totalXp);
    const currentLevel = Number(uRow?.current_level ?? derivedLevel.level) || 1;
    const currentTitle = uRow?.current_title || derivedLevel.title || 'Ignition';

    const fTotals = focusTotalsRes.rows[0];
    const totalMinutes =
      Number(fTotals?.dfa_count ?? 0) > 0
        ? Number(fTotals?.dfa_total_minutes ?? 0)
        : Number(fTotals?.pomo_total_minutes ?? 0);
    const totalHours = totalMinutes / 60;

    const dailyActivity: InsightsDailyBucket[] = dailyRes.rows.map((r) => ({
      date: String(r.date).slice(0, 10),
      focus_time_minutes: Number(r.focus_time_minutes) || 0,
      break_time_minutes: Number(r.break_time_minutes) || 0,
    }));

    let thisWeekMinutes = 0;
    let prevWeekMinutes = 0;
    let isoThisWeekMinutes = 0;
    let isoPrevWeekMinutes = 0;
    for (const row of dailyActivity) {
      if (row.date >= weekStart && row.date <= weekEnd) {
        thisWeekMinutes += row.focus_time_minutes;
      }
      if (row.date >= prevWeekStart && row.date <= prevWeekEnd) {
        prevWeekMinutes += row.focus_time_minutes;
      }
      if (row.date >= isoWeekStart && row.date <= isoWeekEnd) {
        isoThisWeekMinutes += row.focus_time_minutes;
      }
      if (row.date >= isoPrevWeekStart && row.date <= isoPrevWeekEnd) {
        isoPrevWeekMinutes += row.focus_time_minutes;
      }
    }

    const tRow = tasksRes.rows[0];
    const allTotal = Number(tRow?.all_total ?? 0);
    const allCompleted = Number(tRow?.all_completed ?? 0);
    const pendingCount = Number(tRow?.pending_count ?? 0);
    const completedTodayCount = Number(tRow?.completed_today_count ?? 0);
    const lastWeekTotal = Number(tRow?.last_week_total ?? 0);
    const lastWeekCompleted = Number(tRow?.last_week_completed ?? 0);

    const logMap = new Map<string, { total_days: number; this_week_days: number; last_week_days: number }>();
    let thisWeekHabitCompletions = 0;
    let lastWeekHabitCompletions = 0;
    for (const l of habitLogsAggRes.rows) {
      const entry = {
        total_days: Number(l.total_days) || 0,
        this_week_days: Number(l.this_week_days) || 0,
        last_week_days: Number(l.last_week_days) || 0,
      };
      logMap.set(l.habit_id, entry);
      thisWeekHabitCompletions += entry.this_week_days;
      lastWeekHabitCompletions += entry.last_week_days;
    }

    const habitItems: InsightsHabitItem[] = habitsRes.rows.map((h) => {
      const counts = logMap.get(h.id);
      return {
        id: h.id,
        name: h.name,
        icon: h.icon,
        color: h.color,
        current_streak: Number(h.current_streak) || 0,
        longest_streak: Number(h.longest_streak) || 0,
        frequency: h.frequency,
        custom_days: h.custom_days,
        position: h.position,
        total_days: counts?.total_days ?? 0,
        this_week_days: counts?.this_week_days ?? 0,
        last_week_days: counts?.last_week_days ?? 0,
      };
    });

    const activeCount = habitItems.length;
    const weeklyHabitTotal = Math.max(1, activeCount * 7);

    return {
      today,
      weekStart,
      weekEnd,
      monthStart,
      monthEnd,
      user: {
        plan: uRow?.plan || 'free',
        plan_expires_at: uRow?.plan_expires_at ? String(uRow.plan_expires_at) : null,
        total_xp: totalXp,
        current_level: currentLevel,
        current_title: currentTitle,
      },
      focus: {
        totalMinutes,
        totalHours,
        thisWeekMinutes,
        prevWeekMinutes,
        isoThisWeekMinutes,
        isoPrevWeekMinutes,
        dailyActivity,
      },
      tasks: {
        completed: allCompleted,
        total: allTotal,
        todayCompleted: completedTodayCount,
        todayTotal: pendingCount + completedTodayCount,
        pendingCount,
        lastWeekCompleted,
        lastWeekTotal,
      },
      habits: {
        activeCount,
        weeklyCompleted: thisWeekHabitCompletions,
        weeklyTotal: weeklyHabitTotal,
        lastWeekCompleted: lastWeekHabitCompletions,
        items: habitItems,
      },
    };
  });
}

