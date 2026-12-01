import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function mapEndpoints(plan, map) {
  return {
    ...plan,
    directions: plan.directions.map(direction => ({ ...direction, node: map(direction.node) })),
    wires: plan.wires.map(wire => ({
      from: { ...wire.from, node: map(wire.from.node) },
      to: { ...wire.to, node: map(wire.to.node) }
    }))
  };
}

export function planCacheKeys(context, preferredPart = '') {
  const controller = context.components[0];
  const target = context.components.find(node => node.id === context.target);
  const { id: boardId, ...board } = controller;
  const { id: targetId, ...part } = target;
  return {
    exact: digest([1, preferredPart, context.controller, context.target, context.components, context.wires]),
    pair: digest([1, preferredPart, board, part]),
    controller, target, wires: context.wires
  };
}

function portablePlan(keys, plan) {
  const endpoints = new Set([
    keys.controller.id, keys.target.id, ...plan.parts.map(part => part.id)
  ]);
  if (!plan.directions.every(direction => endpoints.has(direction.node)) ||
      !plan.wires.every(wire => endpoints.has(wire.from.node) && endpoints.has(wire.to.node))) return null;
  return mapEndpoints(plan, id => id === keys.controller.id ? '$controller' : id === keys.target.id ? '$target' : id);
}

function restorePlan(keys, portable) {
  const used = new Set();
  for (const [from, pin, to, toPin] of keys.wires) {
    if (from === keys.controller.id) used.add(pin);
    if (to === keys.controller.id) used.add(toPin);
  }
  const allowed = new Set(keys.controller.pins.filter(pin => ['power', 'ground'].includes(pin.kind) || !used.has(pin.id)).map(pin => pin.id));
  const free = endpoint => endpoint.node !== '$controller' || allowed.has(endpoint.pin);
  if (!portable.wires.every(wire => free(wire.from) && free(wire.to)) || !portable.directions.every(free)) return null;
  return mapEndpoints(portable, id => id === '$controller' ? keys.controller.id : id === '$target' ? keys.target.id : id);
}

export function createPinoutPlanCache(databasePath) {
  function query(fn) {
    let db;
    try {
      db = new DatabaseSync(databasePath);
      db.exec(`PRAGMA busy_timeout=500;
        CREATE TABLE IF NOT EXISTS pinout_saved_plans (
          key TEXT PRIMARY KEY, pair TEXT NOT NULL, plan TEXT NOT NULL, portable TEXT, saved INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS pinout_saved_plans_pair ON pinout_saved_plans (pair, saved DESC)`);
      return fn(db);
    } catch {
      return undefined;
    } finally { db?.close(); }
  }

  function candidates(keys) {
    return query(db => {
      const rows = db.prepare(`SELECT key, plan, portable FROM pinout_saved_plans
        WHERE key=? OR (pair=? AND portable IS NOT NULL)
        ORDER BY key=? DESC, saved DESC LIMIT 24`).all(keys.exact, keys.pair, keys.exact);
      const plans = [];
      for (const row of rows) {
        try {
          const plan = row.key === keys.exact ? JSON.parse(row.plan) : restorePlan(keys, JSON.parse(row.portable));
          if (plan) plans.push(plan);
        } catch { /* A damaged saved entry is ignored. */ }
      }
      return plans;
    }) || [];
  }

  function save(keys, plan) {
    if (!plan.wires.length) return;
    const portable = portablePlan(keys, plan);
    query(db => db.prepare(`INSERT INTO pinout_saved_plans VALUES (?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET plan=excluded.plan, portable=excluded.portable, saved=excluded.saved`)
      .run(keys.exact, keys.pair, JSON.stringify(plan), portable ? JSON.stringify(portable) : null, Date.now()));
  }

  return { candidates, save };
}

export function createCodexRemarkLog(databasePath, logPath = '') {
  function withDb(fn) {
    let db;
    try {
      db = new DatabaseSync(databasePath);
      db.exec(`PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS pinout_codex_remarks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at INTEGER NOT NULL,
          target_id TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_name TEXT,
          preferred_part TEXT,
          outcome TEXT NOT NULL,
          cached INTEGER NOT NULL DEFAULT 0,
          summary TEXT NOT NULL,
          missing_part TEXT,
          added_parts TEXT,
          wire_count INTEGER NOT NULL DEFAULT 0,
          validation_errors TEXT,
          circuit_types TEXT
        );
        CREATE INDEX IF NOT EXISTS pinout_codex_remarks_created ON pinout_codex_remarks (created_at DESC)`);
      return fn(db);
    } catch {
      return undefined;
    } finally { db?.close(); }
  }

  function record({
    targetId = '',
    targetType = '',
    targetName = null,
    preferredPart = null,
    outcome = 'no_route',
    cached = false,
    summary = '',
    missingPart = null,
    addedParts = [],
    wireCount = 0,
    validationErrors = [],
    circuitTypes = []
  }) {
    const now = Date.now();
    const cleanSummary = String(summary || '').trim().slice(0, 2000);
    const cleanMissing = typeof missingPart === 'string' && missingPart.trim() ? missingPart.trim().slice(0, 200) : null;
    const cleanParts = Array.isArray(addedParts) ? addedParts.filter(Boolean) : [];
    const cleanErrors = Array.isArray(validationErrors) ? validationErrors.filter(Boolean).map(e => String(e).slice(0, 400)) : [];
    const cleanCircuit = Array.isArray(circuitTypes) ? circuitTypes.filter(Boolean) : [];

    withDb(db => db.prepare(`INSERT INTO pinout_codex_remarks
      (created_at, target_id, target_type, target_name, preferred_part, outcome, cached, summary, missing_part, added_parts, wire_count, validation_errors, circuit_types)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        now, String(targetId), String(targetType), targetName ? String(targetName) : null,
        preferredPart ? String(preferredPart) : null, String(outcome), cached ? 1 : 0,
        cleanSummary, cleanMissing, JSON.stringify(cleanParts), Number(wireCount) || 0,
        JSON.stringify(cleanErrors), JSON.stringify(cleanCircuit)
      ));

    if (logPath) {
      try {
        mkdirSync(path.dirname(logPath), { recursive: true });
        appendFileSync(logPath, JSON.stringify({
          at: new Date(now).toISOString(),
          targetId, targetType, targetName, preferredPart: preferredPart || undefined,
          outcome, cached: Boolean(cached), summary: cleanSummary,
          missingPart: cleanMissing || undefined,
          addedParts: cleanParts.length ? cleanParts : undefined,
          wireCount: Number(wireCount) || 0,
          validationErrors: cleanErrors.length ? cleanErrors : undefined,
          circuitTypes: cleanCircuit
        }) + '\n');
      } catch { /* append-only log is best-effort */ }
    }
  }

  function list({ limit = 50, outcome = null } = {}) {
    const clamped = Math.max(1, Math.min(200, Number(limit) || 50));
    return withDb(db => {
      const rows = outcome
        ? db.prepare(`SELECT * FROM pinout_codex_remarks WHERE outcome=? ORDER BY created_at DESC, id DESC LIMIT ?`).all(String(outcome), clamped)
        : db.prepare(`SELECT * FROM pinout_codex_remarks ORDER BY created_at DESC, id DESC LIMIT ?`).all(clamped);
      return rows.map(row => ({
        id: row.id,
        at: new Date(row.created_at).toISOString(),
        targetId: row.target_id,
        targetType: row.target_type,
        targetName: row.target_name,
        preferredPart: row.preferred_part || undefined,
        outcome: row.outcome,
        cached: Boolean(row.cached),
        summary: row.summary,
        missingPart: row.missing_part || undefined,
        addedParts: JSON.parse(row.added_parts || '[]'),
        wireCount: row.wire_count,
        validationErrors: JSON.parse(row.validation_errors || '[]'),
        circuitTypes: JSON.parse(row.circuit_types || '[]')
      }));
    }) || [];
  }

  return { record, list };
}
