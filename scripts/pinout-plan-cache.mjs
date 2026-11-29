import { createHash } from 'node:crypto';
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
