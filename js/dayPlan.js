// Day plan — the user's own schedule on the day-plan bar: blocks, "no X after…"
// cutoffs, bedtime and default wake time. One `settings` row, day_plan_v1:
//   { wake, bed, items: [ block | cutoff ] }          hours are decimals (8.5 = 8:30)
//   block  – { id, type:'block',  label, from, to, color, hatch?, wake?, mark?, note? }
//   cutoff – { id, type:'cutoff', label, icon, before, color, note? }   hours before bed
// A block with `wake: true` starts at the actual wake-up time instead of `from`.
// New users start with no items (the bar shows only the sun bands); the editor's
// "Load starter schedule" fills in a sample. Loaded before whoop.js and main.js;
// only declares functions + registers listeners.

const DAYPLAN_KEY = 'day_plan_v1';
const DAYPLAN_DEFAULT_WAKE = 8;
const DAYPLAN_DEFAULT_BED = 23.5;
const _DP_COLORS = ['#E39A3C', '#5BC98A', '#C07AE8', '#4A9EFF', '#E25D4A', '#F28B4C'];

const _dpNum = (v, lo, hi, dflt) => (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi) ? v : dflt;
const _dpColor = c => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) ? c : '#8A93A6';
const _dpEsc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const _dpToTime = h => {
  const m = Math.round(h * 60);
  return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
};
const _dpFromTime = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); return m ? +m[1] + +m[2] / 60 : NaN; };

// Whatever's stored → a valid plan. Bad items are dropped, bad numbers fall back
// to the defaults, so a hand-edited or old row can't break the bar.
function normDayPlan(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const wake = _dpNum(r.wake, 3, 12, DAYPLAN_DEFAULT_WAKE);
  const bed = _dpNum(r.bed, 18, 23.98, DAYPLAN_DEFAULT_BED);
  const items = [];
  for (const it of Array.isArray(r.items) ? r.items : []) {
    if (!it || typeof it.label !== 'string' || !it.label.trim()) continue;
    const base = {
      id: typeof it.id === 'string' && it.id ? it.id : 'dp' + items.length,
      label: it.label.trim().slice(0, 40),
      color: _dpColor(it.color),
      ...(typeof it.note === 'string' && it.note ? { note: it.note } : {}),
    };
    if (it.type === 'cutoff') {
      const before = _dpNum(it.before, 0.25, 24, 0);
      if (!before) continue;
      items.push({ ...base, type: 'cutoff', icon: typeof it.icon === 'string' ? it.icon.slice(0, 4) : '', before });
      continue;
    }
    const to = _dpNum(it.to, 0, 23.99, -1);
    const from = it.wake ? wake : _dpNum(it.from, 0, 23.99, -1);
    // A wake-anchored block is kept even if wake moves past its end (it just
    // hides); the user shouldn't lose it by changing their wake time.
    if (to < 0 || from < 0 || (!it.wake && to <= from)) continue;
    items.push({
      ...base, type: 'block', to,
      ...(it.wake ? { wake: true } : { from }),
      ...(it.hatch ? { hatch: true } : {}),
      ...(it.mark === 'sun' || it.mark === 'moon' ? { mark: it.mark } : {}),
    });
  }
  return { wake, bed, items };
}

// Target sleep: from bedtime, across midnight, to the next wake-up. Hours.
function dayPlanSleepHours(wake, bed) { return 24 - bed + wake; }
function fmtSleep(hours) {
  const m = Math.round(hours * 60);
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
}

// The plan as the bar draws it: absolute hours, cutoffs counted back from bed.
function resolveDayPlan(plan, wake, bed) {
  return plan.items.map(it => it.type === 'cutoff'
    ? { id: it.id, label: it.label, icon: it.icon, cut: true, from: bed - it.before, color: it.color, note: it.note || `${it.before}h before bed` }
    : { id: it.id, label: it.label, short: it.label, from: it.wake ? wake : it.from, wake: !!it.wake, to: it.to,
        color: it.color, hatch: !!it.hatch, mark: it.mark, note: it.note });
}

// Dragging on the bar. Pure: given the item as stored, what it becomes with the
// pointer at hour `t` (`grab` = where the drag started). Everything snaps to 15
// minutes and stays between `lo` (left edge of the bar) and `hi` (bedtime).
//   mode 'move' – shift a block, keeping its length     (not for wake-anchored)
//        'l' / 'r' – drag its start / end edge          (wake-anchored: end only)
//        'cut' – drag a cutoff flag; `before` follows the pointer back from bed
function dragDayPlanItem(it, mode, t, grab, lo, hi, wake, bed) {
  const snap = h => Math.round(h * 4) / 4;
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  if (it.type === 'cutoff') return { ...it, before: clamp(snap(bed - t), 0.25, bed - lo - 0.25) };
  const from = it.wake ? wake : it.from;
  if (mode === 'move' && !it.wake) {
    const f = clamp(snap(from + (t - grab)), lo, hi - (it.to - from));
    return { ...it, from: f, to: f + (it.to - from) };
  }
  if (mode === 'l' && !it.wake) return { ...it, from: clamp(snap(t), lo, it.to - 0.25) };
  if (mode === 'r') return { ...it, to: clamp(snap(t), from + 0.25, hi) };
  return it;
}

// A sample schedule to start from (the editor's "Load starter schedule").
function dayPlanStarter() {
  return [
    { id: 's-morning', type: 'block', label: 'Morning routine', wake: true, to: 8.5, mark: 'sun', color: '#F6E2A8' },
    { id: 's-breakfast', type: 'block', label: 'Breakfast', from: 8.5, to: 10, color: '#E39A3C' },
    { id: 's-workout', type: 'block', label: 'Workout', from: 10, to: 13, hatch: true, color: '#5BC98A', note: 'start window, about an hour' },
    { id: 's-lunch', type: 'block', label: 'Lunch', from: 12.5, to: 14.5, color: '#F28B4C', note: '~30 min after the workout' },
    { id: 's-shake', type: 'block', label: 'Protein shake', from: 14.5, to: 18, color: '#C07AE8' },
    { id: 's-dinner', type: 'block', label: 'Dinner', from: 18, to: 20.5, color: '#E25D4A' },
    { id: 's-night', type: 'block', label: 'Night routine', from: 22.5, to: 23.5, mark: 'moon', color: '#9AADD4' },
    { id: 's-caffeine', type: 'cutoff', label: 'No caffeine', icon: '☕', before: 10, color: '#B08968' },
    { id: 's-food', type: 'cutoff', label: 'No food', icon: '🍽️', before: 3, color: '#FF6B6B' },
    { id: 's-liquids', type: 'cutoff', label: 'No liquids', icon: '💧', before: 2, color: '#4A9EFF', note: '2h before bed; a small sip (2–4 oz) for pills is fine' },
    { id: 's-screens', type: 'cutoff', label: 'Screens off', icon: '📱', before: 1, color: '#9B7BD6' },
  ];
}

function getDayPlan() { return normDayPlan(MEM[DAYPLAN_KEY]); }
function dayPlanItems() { return resolveDayPlan(getDayPlan(), WAKE_HOUR, SLEEP_HOUR); }

// Pushes the plan's bedtime / default wake into the globals the day ring and bar
// read. Wake is left alone while WHOOP has today's real wake-up (whoop.js).
function syncDayPlanHours() {
  const p = getDayPlan();
  SLEEP_HOUR = p.bed;
  if (typeof _whoopWakeActive === 'undefined' || !_whoopWakeActive) WAKE_HOUR = p.wake;
}

function saveDayPlan(p) {
  p = normDayPlan(p);
  MEM[DAYPLAN_KEY] = p;
  _syncSetting(DAYPLAN_KEY, p);
  updateDayBar();
  renderDpeBar();
}

// ── Editor ──────────────────────────────────────────────────────────────────
function _dpRows(p) {
  return p.items.map(it => {
    const head = `<li class="dpe-row" data-id="${_dpEsc(it.id)}">`;
    const label = `<input class="task-input dpe-label" data-f="label" value="${_dpEsc(it.label)}" maxlength="40" aria-label="Name">`;
    const tail = `<input type="color" class="dpe-color" data-f="color" value="${it.color}" aria-label="Color">` +
      `<button type="button" class="dpe-del" data-del aria-label="Delete ${_dpEsc(it.label)}">×</button></li>`;
    if (it.type === 'cutoff') {
      return head + `<input class="task-input dpe-icon" data-f="icon" value="${_dpEsc(it.icon)}" maxlength="4" aria-label="Icon">` + label +
        `<span class="dpe-txt">from</span><input type="number" class="task-input dpe-num" data-f="before" min="0.25" max="24" step="0.25" value="${it.before}" aria-label="Hours before bed">` +
        `<span class="dpe-txt">h before bed</span>` + tail;
    }
    return head + label +
      (it.wake ? '<span class="dpe-txt">wake-up</span>'
               : `<input type="time" class="task-input dpe-time" data-f="from" value="${_dpToTime(it.from)}" aria-label="Start">`) +
      `<span class="dpe-txt">–</span><input type="time" class="task-input dpe-time" data-f="to" value="${_dpToTime(it.to)}" aria-label="End">` +
      `<label class="dpe-flex" title="Flexible start: drawn hatched where it overlaps the next block"><input type="checkbox" data-f="hatch"${it.hatch ? ' checked' : ''}> flexible</label>` + tail;
  }).join('');
}

// The draggable copy of the bar at the top of the editor — the only place the
// plan can be dragged; the home page's bar is read-only. A no-op while the
// editor is closed.
function renderDpeBar() {
  const bar = document.getElementById('dpeBar');
  if (!bar || !_dpeModal.classList.contains('open')) return;
  const p = getDayPlan();
  document.getElementById('dpeSleep').textContent = `😴 ${fmtSleep(dayPlanSleepHours(p.wake, p.bed))} of sleep`;
  const n = new Date();
  renderDayPlan(n.getHours() + n.getMinutes() / 60, bar, true);
}

function renderDayPlanEditor() {
  const p = getDayPlan();
  document.getElementById('dpeWake').value = _dpToTime(p.wake);
  document.getElementById('dpeBed').value = _dpToTime(p.bed);
  document.getElementById('dpeList').innerHTML = _dpRows(p) ||
    '<li class="dpe-empty">Nothing here yet — add a block or a cutoff, or load the starter schedule.</li>';
  renderDpeBar();
}

const _dpeModal = document.getElementById('dayPlanModal');
function openDayPlanEditor() { _dpeModal.classList.add('open'); renderDayPlanEditor(); }
document.getElementById('dayPlanOpenBtn')?.addEventListener('click', openDayPlanEditor);
document.getElementById('dayPlan')?.addEventListener('click', e => {
  if (e.target.closest('[data-dp-edit]')) openDayPlanEditor();
});

_dpeModal?.addEventListener('click', e => {
  if (e.target.closest('[data-close]') || e.target === _dpeModal) { _dpeModal.classList.remove('open'); return; }
  const p = getDayPlan();
  const add = e.target.closest('[data-add]');
  const del = e.target.closest('[data-del]');
  if (add) {
    const id = 'dp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const color = _DP_COLORS[p.items.length % _DP_COLORS.length];
    const from = Math.min(Math.floor(p.wake) + 1, 22);
    p.items.push(add.dataset.add === 'cutoff'
      ? { id, type: 'cutoff', label: 'Cutoff', icon: '⏰', before: 3, color }
      : { id, type: 'block', label: 'New block', from, to: from + 1, color });
  } else if (del) {
    p.items = p.items.filter(x => x.id !== del.closest('[data-id]').dataset.id);
  } else if (e.target.closest('[data-starter]')) {
    if (p.items.length && !confirm('Replace your current blocks with the starter schedule?')) return;
    p.items = dayPlanStarter();
  } else return;
  saveDayPlan(p);
  renderDayPlanEditor();
});

// Edits save as you go. An invalid value (end before start, empty name…) marks
// the field red and isn't saved, so the bar never shows a broken item.
_dpeModal?.addEventListener('change', e => {
  const t = e.target, f = t.dataset.f;
  const p = getDayPlan();
  if (t.id === 'dpeWake' || t.id === 'dpeBed') {
    const wake = t.id === 'dpeWake' ? _dpFromTime(t.value) : p.wake;
    const bed = t.id === 'dpeBed' ? _dpFromTime(t.value) : p.bed;
    const ok = wake >= 3 && wake <= 12 && bed >= 18 && bed <= 23.98 && bed - wake >= 6;
    t.classList.toggle('bad', !ok);
    if (ok) saveDayPlan({ ...p, wake, bed });
    return;
  }
  const row = t.closest('[data-id]');
  const it = row && f && p.items.find(x => x.id === row.dataset.id);
  if (!it) return;
  const next = { ...it };
  if (f === 'label') next.label = t.value.trim();
  else if (f === 'icon') next.icon = t.value.trim();
  else if (f === 'color') next.color = t.value;
  else if (f === 'hatch') { if (t.checked) next.hatch = true; else delete next.hatch; }
  else if (f === 'before') next.before = parseFloat(t.value);
  else next[f] = _dpFromTime(t.value);   // from / to
  const ok = normDayPlan({ ...p, items: [next] }).items.length === 1;
  t.classList.toggle('bad', !ok);
  if (ok) saveDayPlan({ ...p, items: p.items.map(x => x === it ? next : x) });
});

// ── Drag on the bar ─────────────────────────────────────────────────────────
// Drag a block to move it, an edge to resize it, a cutoff flag to change how long
// before bed it starts. Only on the bar inside the editor (#dpeBar); the home
// page's bar has no handles. The elements follow the pointer directly
// (renderDayPlan skips while _dpDrag is set); the change is saved once, on drop.
let _dpDrag = null;
let _dpTip = null;
const _dpBar = document.getElementById('dpeBar');

function _dpPreview(d, clientX) {
  const t0 = +_dpBar.dataset.t0, span = +_dpBar.dataset.span;
  const pct = h => ((h - t0) / span * 100).toFixed(2) + '%';
  const n = d.next;
  let text;
  if (n.type === 'cutoff') {
    const at = SLEEP_HOUR - n.before;
    _dpBar.querySelectorAll(`[data-id="${CSS.escape(d.id)}"]`).forEach(x => {
      x.style.left = pct(at);
      const i = x.querySelector('i'); if (i) i.textContent = fmtTick(at);
    });
    text = `${n.label} after ${fmtHourDecimal(at)}`;
  } else {
    const from = n.wake ? WAKE_HOUR : n.from;
    const a = Math.max(from, t0), b = Math.min(n.to, SLEEP_HOUR);
    d.node.style.left = pct(a);
    d.node.style.width = (Math.max(b - a, 0) / span * 100).toFixed(2) + '%';
    text = fmtRange(from, n.to);
  }
  if (!_dpTip) { _dpTip = document.createElement('div'); _dpTip.className = 'dp-tip'; document.body.appendChild(_dpTip); }
  _dpTip.textContent = text;
  _dpTip.style.left = clientX + 'px';
  _dpTip.style.top = (d.trackTop - 8) + 'px';
}

function _dpEnd(commit) {
  const d = _dpDrag;
  _dpDrag = null;
  document.body.classList.remove('dp-dragging');
  if (_dpTip) { _dpTip.remove(); _dpTip = null; }
  if (!d) return;
  if (commit && d.moved) {
    const p = getDayPlan();
    saveDayPlan({ ...p, items: p.items.map(x => x.id === d.id ? d.next : x) });
    renderDayPlanEditor();   // the rows' times changed too
  } else renderDpeBar();     // cancelled or just a click: redraw as it was
}

_dpBar?.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const node = e.target.closest('.dp-blk[data-id], .dp-flag--drag[data-id]');
  if (!node) return;
  const it = getDayPlan().items.find(x => x.id === node.dataset.id);
  if (!it) return;
  const h = e.target.closest('.dp-h');
  const mode = it.type === 'cutoff' ? 'cut' : h ? (h.classList.contains('dp-h-l') ? 'l' : 'r') : 'move';
  if (mode === 'move' && it.wake) return;   // starts at wake-up; nothing to move
  const track = _dpBar.querySelector('.dp-track').getBoundingClientRect();
  const t0 = +_dpBar.dataset.t0, span = +_dpBar.dataset.span;
  const at = x => t0 + (x - track.left) / track.width * span;
  _dpDrag = { id: it.id, it, next: it, mode, node, at, grab: at(e.clientX), x0: e.clientX, moved: false,
              lo: Math.ceil(t0 * 4) / 4, hi: Math.min(SLEEP_HOUR, 23.99), trackTop: track.top };
  node.setPointerCapture(e.pointerId);
  e.preventDefault();
});
_dpBar?.addEventListener('pointermove', e => {
  const d = _dpDrag;
  if (!d || (!d.moved && Math.abs(e.clientX - d.x0) < 3)) return;
  d.moved = true;
  document.body.classList.add('dp-dragging');
  d.next = dragDayPlanItem(d.it, d.mode, d.at(e.clientX), d.grab, d.lo, d.hi, WAKE_HOUR, SLEEP_HOUR);
  _dpPreview(d, e.clientX);
});
_dpBar?.addEventListener('pointerup', () => _dpEnd(true));
_dpBar?.addEventListener('pointercancel', () => _dpEnd(false));
