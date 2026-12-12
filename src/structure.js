/*
 * structure.js - a flow graph turned into structured code (if/else, loops).
 *
 * A flowchart is a graph; C++ is nested blocks. The algorithm walks the graph
 * from Start and emits a statement per shape. Decisions become if/else: the
 * join is the first shape both sides reach. A connector that goes back to a
 * shape every path already went through (a back-edge, found with dominators)
 * makes a loop. Code is only ever left at the end of its block, by `break`
 * (to the loop's exit) or by `continue` (to the loop's head), so a flowchart
 * that needs anything else is reported as an error instead of compiled wrong.
 *
 * The result is a tree of items:
 *   { t: 'stmt', node }                                   process / input / output
 *   { t: 'return', node, implicit }                       End shape
 *   { t: 'if', node, negate, then: [..], else: [..]|null }
 *   { t: 'while', node, negate, body }                    node null = while (true)
 *   { t: 'dowhile', node, negate, body }
 *   { t: 'for', init, cond, step, body }
 *   { t: 'jump', kind: 'break'|'continue', node }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FCC = root.FCC || {};
    root.FCC.structure = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function structure(graph) {
    const byId = graph.nodes;
    const warnings = [];
    const name = (id) => { const node = byId.get(id); return node ? `"${node.title}"` : 'a shape'; };
    const fail = (message, nodeId) => { throw Object.assign(new Error(message), { nodeId: nodeId || null }); };

    // --- successors and predecessors -------------------------------------
    const succ = new Map();
    const preds = new Map();
    for (const id of byId.keys()) preds.set(id, new Set());
    for (const [id, node] of byId) {
      succ.set(id, node.out.map((edge) => edge.to));
      for (const next of succ.get(id)) preds.get(next).add(id);
    }

    // --- dominators (Cooper, Harvey, Kennedy, on a reverse postorder) -----
    const order = [];
    const done = new Set([graph.entry]);
    const stack = [[graph.entry, 0]];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const next = succ.get(frame[0]);
      if (frame[1] < next.length) {
        const target = next[frame[1]++];
        if (!done.has(target)) { done.add(target); stack.push([target, 0]); }
      } else {
        order.push(frame[0]);
        stack.pop();
      }
    }
    order.reverse();
    const index = new Map(order.map((id, i) => [id, i]));
    const idom = new Array(order.length).fill(-1);
    idom[0] = 0;
    const intersect = (a, b) => {
      while (a !== b) {
        while (a > b) a = idom[a];
        while (b > a) b = idom[b];
      }
      return a;
    };
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 1; i < order.length; i++) {
        let next = -1;
        for (const p of preds.get(order[i])) {
          const pi = index.get(p);
          if (idom[pi] !== -1) next = next === -1 ? pi : intersect(pi, next);
        }
        if (next !== -1 && idom[i] !== next) { idom[i] = next; changed = true; }
      }
    }
    const dominates = (a, b) => {
      const ai = index.get(a);
      for (let x = index.get(b); x !== ai; x = idom[x]) if (x === 0) return false;
      return true;
    };

    // --- loops: one per back-edge target ----------------------------------
    const loops = new Map(); // header id -> { header, body: Set, back: [ids], exits: [{ from, to }] }
    for (const u of order) {
      for (const v of succ.get(u)) {
        if (dominates(v, u)) {
          if (!loops.has(v)) loops.set(v, { header: v, body: new Set([v]), back: [], exits: [] });
          loops.get(v).back.push(u);
        }
      }
    }
    for (const loop of loops.values()) {
      const work = loop.back.slice();
      while (work.length) {
        const id = work.pop();
        if (loop.body.has(id)) continue;
        loop.body.add(id);
        for (const p of preds.get(id)) work.push(p);
      }
      for (const id of loop.body) {
        for (const next of succ.get(id)) if (!loop.body.has(next)) loop.exits.push({ from: id, to: next });
      }
    }

    // --- emitting ---------------------------------------------------------
    const used = new Set();

    const reachWithin = (start, stops) => {
      if (stops.includes(start)) return [];
      const out = [];
      const seen = new Set([start]);
      const queue = [start];
      while (queue.length) {
        const id = queue.shift();
        out.push(id);
        for (const next of succ.get(id)) {
          if (!stops.includes(next) && !seen.has(next)) { seen.add(next); queue.push(next); }
        }
      }
      return out;
    };
    // The first shape that both sides reach without leaving the region bounded by `stops`.
    const join = (a, b, stops) => {
      const fromB = new Set(reachWithin(b, stops));
      for (const id of reachWithin(a, stops)) if (fromB.has(id)) return id;
      return null;
    };

    // What kind of loop starts at h, where its body starts and where it leaves.
    const form = (h) => {
      const loop = loops.get(h);
      const targets = [...new Set(loop.exits.map((exit) => exit.to))];
      if (targets.length > 1) {
        fail(`The loop at ${name(h)} leaves to two different places (${targets.map(name).join(' and ')}). Every exit of a loop must lead to the same shape.`);
      }
      const exit = targets.length === 1 ? targets[0] : null;
      if (byId.get(h).kind === 'decision') {
        const [t, f] = succ.get(h);
        const reaches = (from, target) => reachWithin(from, [h]).includes(target);
        if (loop.back.every((u) => reaches(t, u)) && !loop.body.has(f)) return { kind: 'while', body: t, exit: f, negate: false };
        if (loop.back.every((u) => reaches(f, u)) && !loop.body.has(t)) return { kind: 'while', body: f, exit: t, negate: true };
      }
      const latch = loop.back.length === 1 ? loop.back[0] : null;
      if (latch !== null && byId.get(latch).kind === 'decision' && exit !== null
        && succ.get(latch).includes(h) && succ.get(latch).includes(exit)) {
        return { kind: 'dowhile', body: h, exit, latch };
      }
      return { kind: 'endless', body: h, exit };
    };

    // init -> decision -> body -> step -> back to the decision: a classic for loop.
    const detectFor = (p) => {
      const init = byId.get(p);
      const h = succ.get(p)[0];
      if (init.kind !== 'process' || h === undefined || !loops.has(h) || byId.get(h).kind !== 'decision') return null;
      const loop = loops.get(h);
      // The init must sit just before the loop, and the loop must have exactly those two ways in.
      if (loop.body.has(p) || loop.back.length !== 1 || preds.get(h).size !== 2 || preds.get(p).size !== 1) return null;
      const step = byId.get(loop.back[0]);
      if (step.kind !== 'process' || init.lines.length !== 1 || step.lines.length !== 1) return null;
      const info = form(h);
      return info.kind === 'while' && !info.negate ? { init, h, step: loop.back[0], info } : null;
    };

    // A `continue` at the very end of a loop body only repeats what the loop does anyway.
    const endsWithJump = (seq, kind) => {
      const last = seq[seq.length - 1];
      if (!last) return false;
      if (last.t === 'jump') return last.kind === kind;
      return last.t === 'if' && !!last.else && endsWithJump(last.then, kind) && endsWithJump(last.else, kind);
    };
    const removeTrailingJump = (seq, kind) => {
      const last = seq[seq.length - 1];
      if (last.t === 'jump') { seq.pop(); return; }
      removeTrailingJump(last.then, kind);
      removeTrailingJump(last.else, kind);
      if (last.then.length === 0 && last.else.length === 0) seq.pop();
    };
    const stripTrailing = (seq, kind) => {
      if (endsWithJump(seq, kind)) removeTrailingJump(seq, kind);
    };

    function emitLoop(h, stops) {
      const info = form(h);
      // The exit shape is a stop, so that a branch can `break` to it. An End shape is not a
      // stop: a branch that reaches it just returns.
      const exitStops = info.exit !== null && byId.get(info.exit).kind !== 'end' ? [info.exit] : [];
      if (info.kind === 'while') {
        used.add(h); // the body starts after the head, so nothing else marks it
        const body = emitSequence(info.body, stops.concat([h], exitStops), { header: h, step: null, exit: info.exit });
        stripTrailing(body.seq, 'continue');
        return { stmts: [{ t: 'while', node: byId.get(h), negate: info.negate, body: body.seq }], outcome: { stop: info.exit } };
      }
      if (info.kind === 'dowhile') {
        // The latch is the last shape of the body, so falling off the end is reaching it.
        used.add(info.latch);
        const body = emitSequence(h, stops.concat(exitStops, [info.latch]), { header: info.latch, step: null, exit: info.exit }, true);
        const negate = succ.get(info.latch)[0] !== h;
        return { stmts: [{ t: 'dowhile', node: byId.get(info.latch), negate, body: body.seq }], outcome: { stop: info.exit } };
      }
      const body = emitSequence(h, stops.concat([h], exitStops), { header: h, step: null, exit: info.exit }, true);
      stripTrailing(body.seq, 'continue');
      // An End exit is reached by a branch that already returned inside; any other exit follows the loop.
      const followed = exitStops.length === 1;
      return { stmts: [{ t: 'while', node: null, negate: false, body: body.seq }],
        outcome: followed ? { stop: info.exit } : { unreachable: true } };
    }

    function emitFor(f, stops) {
      used.add(f.h);
      used.add(f.step);
      const exitStops = f.info.exit !== null && byId.get(f.info.exit).kind !== 'end' ? [f.info.exit] : [];
      const body = emitSequence(f.info.body, stops.concat([f.h, f.step], exitStops),
        { header: f.h, step: f.step, exit: f.info.exit });
      stripTrailing(body.seq, 'continue');
      return { stmts: [{ t: 'for', init: f.init, cond: byId.get(f.h), step: byId.get(f.step), body: body.seq }],
        outcome: { stop: f.info.exit } };
    }

    function emitDecision(d, stops, loop) {
      const node = byId.get(d);
      const [t, f] = succ.get(d);
      const innermost = stops.length ? stops[stops.length - 1] : null;
      const found = join(t, f, stops);
      const inner = found !== null ? stops.concat([found]) : stops;
      const rT = emitSequence(t, inner, loop);
      const rF = emitSequence(f, inner, loop);
      // How a branch ends: 'fall' reaches the join, 'continue'/'break' leave the loop, 'exit' never comes back.
      // Loop targets come first: inside a loop body, reaching the exit shape is a break, not a fall-through.
      const kindOf = (r) => {
        if (r.stop === undefined) return 'exit';
        if (loop && (r.stop === loop.header || r.stop === loop.step)) return 'continue';
        if (loop && r.stop === loop.exit) return 'break';
        return r.stop === (found !== null ? found : innermost) ? 'fall' : null;
      };
      const kT = kindOf(rT);
      const kF = kindOf(rF);
      const bad = kT === null ? rT : kF === null ? rF : null;
      if (bad) {
        fail(`A branch of ${name(d)} leaves its block sideways: it goes to ${name(bad.stop)} instead of the end of the block. FCC can only leave a block by reaching its end, with break, or with continue. Redraw that connector to the end of the block it is in.`, d);
      }
      const j = found !== null ? found : kT === 'fall' || kF === 'fall' ? innermost : null;
      const jump = (kind) => ({ t: 'jump', kind, node });
      const leaves = (kind) => kind === 'continue' || kind === 'break';
      const thenSeq = rT.seq.concat(leaves(kT) ? [jump(kT)] : []);
      const elseSeq = rF.seq.concat(leaves(kF) ? [jump(kF)] : []);
      let stmts = [];
      if (thenSeq.length === 0 && kT === 'fall') {
        // Empty Yes side: test the opposite condition and keep the No side only.
        stmts = elseSeq.length ? [{ t: 'if', node, negate: true, then: elseSeq, else: null }] : [];
      } else if (kT === 'fall' || (kT === 'exit' && elseSeq.length === 1 && elseSeq[0].t === 'if')) {
        if (thenSeq.length || elseSeq.length) stmts = [{ t: 'if', node, negate: false, then: thenSeq, else: elseSeq.length ? elseSeq : null }];
      } else if (thenSeq.length || elseSeq.length) {
        // The Yes side never comes back (it returns, breaks or continues), so no `else` is needed.
        stmts = thenSeq.length ? [{ t: 'if', node, negate: false, then: thenSeq, else: null }].concat(elseSeq) : elseSeq;
      }
      return { stmts, outcome: kT === 'fall' || kF === 'fall' ? { stop: j } : { unreachable: true } };
    }

    // Emits the shapes from `start` on, until the flow leaves the region bounded by `stops`.
    // Returns { seq, stop } when it stops at one of them, { seq, exit } at an End shape,
    // or { seq, unreachable } when no path comes back. `isHead` is set when `start` is the
    // first shape of a loop that has already been entered (do-while, while (true)).
    function emitSequence(start, stops, loop, isHead) {
      const seq = [];
      let id = start;
      let previous = null;
      for (;;) {
        if (id === null) {
          seq.push({ t: 'return', node: byId.get(previous), implicit: true });
          warnings.push(`${name(previous)} has no outgoing connector, so the program ends there.`);
          return { seq, exit: true };
        }
        const first = isHead;
        isHead = false;
        if (!first && stops.includes(id)) return { seq, stop: id };
        if (used.has(id)) {
          // Typical causes: a connector into the middle of a loop that is entered twice, or a jump into a finished block.
          fail(`A connector leads to ${name(id)}, which is already part of the code. FCC cannot jump into the middle of finished code (it does not generate goto). Redraw that connector to the first shape of its block.`, id);
        }
        previous = id;
        const node = byId.get(id);
        if (node.kind === 'end') { used.add(id); seq.push({ t: 'return', node }); return { seq, exit: true }; }
        let result = null;
        if (!first && loops.has(id)) {
          result = emitLoop(id, stops); // a loop whose body starts later marks its head as used itself
        } else {
          used.add(id);
          if (node.kind === 'decision') result = emitDecision(id, stops, loop);
          else {
            const forLoop = detectFor(id);
            if (forLoop) result = emitFor(forLoop, stops);
            else seq.push({ t: 'stmt', node });
          }
        }
        if (result) {
          for (const stmt of result.stmts) seq.push(stmt);
          if (result.outcome.stop !== undefined) { id = result.outcome.stop; previous = id; continue; }
          return { seq, unreachable: result.outcome.unreachable };
        }
        const next = succ.get(id);
        id = next.length ? next[0] : null;
      }
    }

    const root = emitSequence(graph.entry, [], null, true);
    for (const id of order) {
      if (!used.has(id)) warnings.push(`${name(id)} can never be reached: nothing leads to it after the code before it has finished.`);
    }
    return { body: root.seq, warnings };
  }

  return { structure };
}));
