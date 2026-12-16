// UI: list, add/edit, touchpoint logging, ideas & drafts, settings, import/export.
(function () {
  const S = NT.store;
  const $ = sel => document.querySelector(sel);

  let people = S.loadPeople();
  // tab: 'network' (your connections) or 'potential' (level-0 people you want to connect with)
  const view = { query: '', filter: 'all', sort: 'due', tab: 'network' };
  const inTab = p => (view.tab === 'potential' ? p.prospect : !p.prospect);
  const network = () => people.filter(p => !p.prospect);

  // ---------- helpers ----------
  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
    return el;
  }
  NT.icons.hydrate();
  const ico = (name, opts) => NT.icon(name, opts);
  const fullName = p => [p.firstName, p.lastName].filter(Boolean).join(' ');
  const byId = id => people.find(p => p.id === id);

  function persist() { S.savePeople(people); render(); }

  // Clicking the dimmed backdrop closes a popup window, the same as Cancel. Clicks on the dialog's own padding
  // also target the <dialog>, so the click position is checked against its box. The press has to start outside
  // too, so dragging a text selection out of a field doesn't close it.
  function closeOnClickOutside(dlg) {
    const outside = e => {
      const r = dlg.getBoundingClientRect();
      return e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    };
    let downOutside = false;
    dlg.addEventListener('pointerdown', e => { downOutside = outside(e); });
    dlg.addEventListener('click', e => { if (downOutside && outside(e)) dlg.close(); downOutside = false; });
  }

  // ---------- popups keep their scrolling to themselves ----------
  // Every popup is a native <dialog>, so this is done once for all of them:
  // 1. CSS overscroll-behavior: contain on every scroll area inside a popup (no scroll chaining).
  // 2. While any popup is open, the page behind is locked (html overflow: hidden; scrollbar-gutter: stable keeps
  //    the layout from shifting). On iOS Safari, overflow: hidden alone doesn't stop touch scrolling, so a
  //    touchmove guard blocks any drag that isn't inside something in the popup that can scroll. The lock is
  //    counted from the open dialogs, so stacked popups only unlock when the last one closes, and the page is put
  //    back exactly where it was.
  // 3. Wheel/trackpad at a popup's top or bottom edge: a small rubber band (desktop browsers mostly lack one).
  //    Touch keeps the browser's own bounce, which overscroll-behavior: contain leaves in place.
  const html = document.documentElement;
  let lockedY = null;
  function syncScrollLock() {
    const open = document.querySelectorAll('dialog[open]').length > 0;
    if (open && lockedY === null) {
      lockedY = window.scrollY;
      html.classList.add('scroll-locked');
    } else if (!open && lockedY !== null) {
      const y = lockedY;
      lockedY = null;
      html.classList.remove('scroll-locked');
      if (window.scrollY !== y) window.scrollTo({ top: y, behavior: 'instant' });
    }
  }
  // Nearest element between `el` and `stop` (inclusive) that can actually scroll vertically.
  function scrollableUpTo(el, stop) {
    for (let n = el; n && n !== stop.parentElement; n = n.parentElement) {
      if (n.nodeType !== 1) continue;
      const oy = getComputedStyle(n).overflowY;
      if ((oy === 'auto' || oy === 'scroll' || n.tagName === 'TEXTAREA') && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return null;
  }
  document.addEventListener('touchmove', e => {
    if (lockedY === null) return;
    const top = [...document.querySelectorAll('dialog[open]')].pop();
    if (!top || !top.contains(e.target)) { e.preventDefault(); return; }
    // The backdrop belongs to the <dialog> element too, so a drag on it has the dialog as its target: check where.
    const t = e.touches[0], r = top.getBoundingClientRect();
    const onBackdrop = e.target === top && t && (t.clientX < r.left || t.clientX > r.right || t.clientY < r.top || t.clientY > r.bottom);
    if (onBackdrop || !scrollableUpTo(e.target, top)) e.preventDefault();
  }, { passive: false });

  // Rubber band: past the edge, the content moves with growing resistance (it can never pass MAX px), then
  // springs back as soon as real input stops. No timers, flags or CSS transitions: one rAF loop runs while the
  // content is stretched. Each frame it either holds (input in the last IDLE ms) or follows a critically damped
  // spring from the current offset and velocity, so any new input takes over on the spot.
  // - Reversing while stretched first eats the stretch, and the rest of that same wheel delta scrolls the popup.
  // - Pulling again mid-spring keeps building from the current offset.
  // - Trackpad momentum (same direction, shrinking deltas) is ignored, so a fling's tail doesn't hold or re-pull it.
  // - Wheel events are only cancelled while stretched or pushing past an edge; otherwise scrolling is native.
  // Touch keeps the browser's own bounce (overscroll-behavior: contain leaves it in place). Reduced motion: hard stop.
  function rubberBand(box) {
    const MAX = 56, K = 220;   // max stretch (px), and how quickly resistance builds
    const W = 26;              // spring angular frequency: critically damped, settles in ~330 ms from a full stretch
    const IDLE = 70;           // ms without real input before the spring takes over
    let offset = 0, vel = 0, raf = 0;
    let lastInput = 0, spring = null; // spring: { x0, v0, t0 } while springing back, null while held
    let prev = { t: 0, abs: 0, sign: 0 }; // previous wheel event, for momentum detection
    const stretch = p => Math.sign(p) * MAX * (1 - 1 / (1 + Math.abs(p) / K));
    const unstretch = o => Math.sign(o) * K * (1 / (1 - Math.min(Math.abs(o), MAX - 0.01) / MAX) - 1);
    // The offset only applies while stretched, so at rest nothing is translated (a translate, even 0, would change
    // how the fixed-position menus inside are placed).
    const draw = () => {
      box.style.setProperty('--overscroll', offset.toFixed(2) + 'px');
      box.classList.toggle('overscrolling', offset !== 0);
    };
    // One loop while stretched: hold during input, otherwise spring from wherever the offset and velocity are now.
    function frame(now) {
      raf = 0;
      if (offset === 0) { vel = 0; spring = null; return; }
      if (now - lastInput < IDLE) {
        spring = null; // still being pushed: hold
      } else {
        if (!spring) spring = { x0: offset, v0: vel, t0: now };
        // Critically damped spring, closed form (exact at any frame rate): x(t) = (x0 + (v0 + W x0) t) e^(-W t)
        const t = (now - spring.t0) / 1000, b = spring.v0 + W * spring.x0, decay = Math.exp(-W * t);
        offset = (spring.x0 + b * t) * decay;
        vel = (spring.v0 - W * b * t) * decay;
        if (Math.abs(offset) < 0.3 && Math.abs(vel) < 10) { offset = 0; vel = 0; spring = null; }
      }
      draw();
      if (offset !== 0) raf = requestAnimationFrame(frame);
    }
    const run = () => { if (!raf) raf = requestAnimationFrame(frame); };

    box.addEventListener('wheel', e => {
      if (e.ctrlKey) return; // pinch-zoom on a trackpad
      const dlg = box.closest('dialog');
      if (e.target === dlg) { // over the backdrop: nothing to scroll there
        const r = dlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) { e.preventDefault(); return; }
      }
      // Something scrollable inside (a textarea, the timeline, a menu) handles its own wheel.
      const inner = scrollableUpTo(e.target, box);
      if (inner && inner !== box) return;
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.clientHeight : 1);
      if (!dy) return;
      const now = performance.now(), abs = Math.abs(dy), sign = Math.sign(dy);
      // Momentum: the trackpad's coasting tail arrives quickly, in the same direction, with shrinking deltas.
      const momentum = sign === prev.sign && now - prev.t < 60 && abs < prev.abs * 0.98;
      prev = { t: now, abs, sign };
      const atTop = box.scrollTop <= 0;
      const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
      // offset > 0: stretched down from the top (pulling with dy < 0); offset < 0: stretched up from the bottom.
      const pushing = (offset > 0 && dy < 0) || (offset < 0 && dy > 0) || (offset === 0 && ((dy < 0 && atTop) || (dy > 0 && atBottom)));
      const reversing = (offset > 0 && dy > 0) || (offset < 0 && dy < 0);
      if (!pushing && !reversing) return; // ordinary scrolling inside the popup: leave it native
      e.preventDefault();
      if (!motionOK()) return; // reduced motion: hard stop at the edge
      if (pushing) {
        if (momentum) return; // a fling's tail: don't hold the stretch or add to it
        offset = stretch(unstretch(offset) - dy); // keep building from the current offset
      } else {
        // Reversing: give the stretch back 1:1 on screen (no resistance going home); whatever is left of this
        // delta scrolls the popup right away, so it's one continuous motion.
        const next = offset - dy;
        if (Math.sign(next) === Math.sign(offset)) offset = next;
        else { offset = 0; box.scrollTop += -next; }
      }
      vel = 0;
      spring = null;
      lastInput = now;
      draw();
      run();
    }, { passive: false });
  }

  // ---------- motion ----------
  // Frequency rule: things done all the time (typing, filtering, sorting, switching tabs, opening menus) are instant.
  // Less frequent changes to the data (add, delete, log, move, import, undo) animate the rows into place with a View
  // Transition, so you can see where things went. Everything is skipped with reduced motion.
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motionOK = () => !reduceMotion.matches;
  let vtDone = Promise.resolve(); // settles once the latest transition has updated the DOM
  function withTransition(update) {
    if (!document.startViewTransition || !motionOK()) { update(); return; }
    vtDone = document.startViewTransition(update).updateCallbackDone.catch(() => {});
  }
  const vtName = p => 'view-transition-name: r-' + CSS.escape(p.id);
  // Save now; redraw the list with rows moving to their new places.
  function persistAnimated() { S.savePeople(people); withTransition(render); }
  // Brief tint on a row that just changed, so the eye finds it (staging).
  function flashRow(id) {
    if (!motionOK()) return;
    vtDone.then(() => flashRowNow(id)); // after the list is redrawn, or the flash lands on a row that's being replaced
  }
  function flashRowNow(id) {
    const el = document.querySelector('#list .row[data-id="' + CSS.escape(id) + '"]');
    if (!el) return;
    const tint = getComputedStyle(document.documentElement).getPropertyValue('--accent-soft').trim();
    el.animate([{ backgroundColor: tint }, { backgroundColor: 'transparent' }], { duration: 1100, easing: 'cubic-bezier(.2, .8, .2, 1)', delay: 200 });
  }
  // Short horizontal nudge on an error message (exaggerated feedback); restarts if the error repeats.
  function nudge(el) {
    el.classList.remove('nudge');
    void el.offsetWidth;
    el.classList.add('nudge');
  }

  let toastTimer, toastLeave;
  function hideToast() {
    const t = $('#toast');
    if (t.hidden) return;
    t.classList.add('leaving');
    clearTimeout(toastLeave);
    toastLeave = setTimeout(() => { t.hidden = true; t.classList.remove('leaving'); }, 140);
  }
  function toast(msg, action) {
    const t = $('#toast');
    const wasShown = !t.hidden && !t.classList.contains('leaving');
    clearTimeout(toastLeave);
    t.classList.remove('leaving');
    t.replaceChildren(h('span', {}, msg));
    if (action) t.append(h('button', { onclick: () => { action.fn(); hideToast(); } }, action.label));
    t.hidden = false;
    // Already showing: a small pop says "this is new" without replaying the entrance.
    if (wasShown && motionOK()) t.animate([{ scale: '0.97' }, { scale: '1' }], { duration: 260, easing: 'cubic-bezier(.34, 1.4, .64, 1)' });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? action.ms || 6000 : 2500);
  }

  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text;
      document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    if (btn) { // confirm on the button that was clicked
      if (!btn.dataset.label) btn.dataset.label = btn.textContent;
      clearTimeout(btn._copied);
      btn.classList.add('copied');
      btn.replaceChildren(ico('check', { size: 14 }), h('span', {}, 'Copied'));
      btn._copied = setTimeout(() => { btn.textContent = btn.dataset.label; btn.classList.remove('copied'); }, 1400);
    } else toast('Copied to clipboard');
  }

  function setBusy(btn, statusEl, busy, msg = '') {
    btn.disabled = busy;
    statusEl.replaceChildren();
    statusEl.classList.remove('error');
    if (busy) statusEl.append(h('span', { class: 'spinner' }), msg);
  }
  // Placeholder shapes shown while the AI works, laid out like the real result so nothing jumps when it arrives.
  const sk = (w, cls = '') => h('span', { class: ('sk ' + cls).trim(), style: 'width:' + w });
  const skeletonIdeas = n => Array.from({ length: n }, (_, i) => h('div', { class: 'idea is-loading', 'aria-hidden': 'true' },
    sk(['62%', '48%', '70%', '55%', '66%'][i % 5]), sk('84px', 'sk-meta'), sk('92%', 'sk-full'), sk('40%', 'sk-full sk-small')));
  const skeletonOptions = n => Array.from({ length: n }, (_, i) => h('div', { class: 'option is-loading', 'aria-hidden': 'true' },
    sk(['46%', '58%', '40%'][i % 3]), sk('56px', 'sk-link'), sk('64%', 'sk-small')));
  const skeletonDraft = () => h('div', { class: 'draft-skeleton', 'aria-hidden': 'true' },
    sk('100%'), sk('96%'), sk('88%'), sk('93%'), sk('52%'));

  function showError(statusEl, err) {
    statusEl.replaceChildren(err.message || String(err));
    statusEl.classList.add('error');
    nudge(statusEl);
  }

  // ---------- list ----------
  // Search is forgiving: case, accents ("jose" finds "José"), extra spaces, and phone punctuation don't matter.
  const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function matches(p, q) {
    if (!q) return true;
    if (q.startsWith('#')) return p.tags.some(t => fold(t).startsWith(q.slice(1).trim()));
    const hay = fold([fullName(p), ...p.jobs.flatMap(j => [j.title, j.company]), ...S.studentOrgs(p).flatMap(o => [o.name, o.role]), S.studyLabel(p, ' '), p.student ? 'student' : '', p.location, p.relationship, p.interests, p.notes, p.metAt, p.ask, p.email, p.phone, (p.phone || '').replace(/\D/g, ''), ...p.tags, ...p.history.flatMap(x => [x.type, x.note])]
      .join(' '));
    return q.split(/\s+/).every(w => hay.includes(w));
  }

  function visible() {
    const q = fold(view.query.trim());
    let list = people.filter(p => inTab(p) && matches(p, q));
    if (view.tab === 'network') { // due dates and Build/Maintain don't apply to potential connections
      if (view.filter === 'overdue') list = list.filter(p => S.dueInfo(p).days < 0);
      else if (view.filter === 'soon') list = list.filter(p => S.dueInfo(p).days <= 7);
      else if (view.filter === 'build' || view.filter === 'maintain') list = list.filter(p => p.mode === view.filter);
    }
    const score = p => goalView.scores.get(p.id)?.score ?? -1; // unranked people go last
    // Potential connections: most recently met first; people you haven't met yet after, newest added first.
    const byMet = (a, b) => (b.metDate || '').localeCompare(a.metDate || '') || (b.createdAt || '').localeCompare(a.createdAt || '');
    const tiebreak = view.tab === 'potential' ? byMet : (a, b) => S.dueInfo(a).days - S.dueInfo(b).days;
    const cmp = {
      goal: (a, b) => score(b) - score(a) || tiebreak(a, b),
      due: (a, b) => S.dueInfo(a).days - S.dueInfo(b).days,
      met: byMet,
      // soonest deadline first; people without one after, most recently met first
      contactBy: (a, b) => (a.contactBy || '9999').localeCompare(b.contactBy || '9999') || byMet(a, b),
      name: (a, b) => fullName(a).localeCompare(fullName(b)),
      level: (a, b) => b.level - a.level || fullName(a).localeCompare(fullName(b)),
    }[view.sort];
    return list.sort(cmp);
  }

  // First job (or first org if no job), with "+N" when there are more roles.
  function subtitle(p) {
    const orgs = S.studentOrgs(p), study = S.studyLabel(p);
    const first = p.jobs[0] ? S.jobLabel(p.jobs[0], ' · ') : study || (orgs[0] ? S.orgLabel(orgs[0]) : '');
    const more = p.jobs.length + orgs.length + (study ? 1 : 0) - 1;
    return first ? (more > 0 ? `${first}  +${more}` : first) : '—';
  }
  function allRoles(p) {
    const study = S.studyLabel(p, ', ');
    return [...p.jobs.map(j => S.jobLabel(j)), study ? `Student: ${study}` : '', ...S.studentOrgs(p).map(S.orgLabel)].filter(Boolean).join('\n');
  }

  // In the goal sort, a score badge sits next to the name and the reason replaces the job line (roles stay in its tooltip).
  function goalBadge(p) {
    if (view.sort !== 'goal' || !goalView.goal) return null;
    if (rankingIds.has(p.id)) return h('span', { class: 'goal-score sk-chip', 'aria-label': 'Ranking…' });
    const g = goalView.scores.get(p.id);
    if (!g) return h('span', { class: 'goal-score', title: 'Not ranked for this goal yet' }, '–');
    const tier = g.score >= 70 ? 'high' : g.score >= 40 ? 'mid' : '';
    return h('span', { class: `goal-score ${tier}`, title: `Goal relevance ${g.score}/100: ${g.reason}` }, g.score);
  }

  function tagsCell(p) {
    if (!p.tags.length) return h('span', { class: 'tags col-opt empty-cell' }, '—');
    return h('span', { class: 'tags col-opt' },
      p.tags.map(t => h('span', { class: 'tag', 'data-t': t, title: `Filter by #${t}`, onclick: () => setQuery('#' + t) }, t)),
      h('span', { class: 'tag more', hidden: true, tabindex: '0', 'aria-haspopup': 'true' }));
  }

  // Days until a potential connection's Contact by date (negative = missed), or null if none is set.
  function contactByDays(p) {
    if (!p.prospect || !p.contactBy) return null;
    const [y, m, d] = p.contactBy.split('-').map(Number);
    const [ty, tm, td] = S.todayISO().split('-').map(Number);
    return Math.round((new Date(y, m - 1, d) - new Date(ty, tm - 1, td)) / 86400000);
  }
  // Overdue = a network touchpoint past due, or a missed Contact by date.
  const isOverdue = p => (p.prospect ? (contactByDays(p) ?? 0) < 0 : S.dueInfo(p).days < 0);
  function whoCell(p) {
    const g = view.sort === 'goal' ? goalView.scores.get(p.id) : null;
    return h('div', { class: 'who', title: 'Edit', onclick: () => openPerson(p.id) },
      h('span', { class: 'name' }, fullName(p), goalBadge(p)),
      g && g.reason
        ? h('span', { class: 'job reason', title: `${g.reason}\n\n${allRoles(p)}` }, g.reason)
        : h('span', { class: 'job', title: allRoles(p) }, subtitle(p)));
  }
  const shortDate = iso => {
    const [y, m, d] = iso.split('-').map(Number);
    const sameYear = y === new Date().getFullYear();
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  };

  const LIST_HEAD = {
    network: [['Next'], ['Person'], ['Location', 'col-opt'], ['Level'], ['Relationship', 'col-opt'], ['Goal'], ['Tags', 'col-opt'], ['']],
    potential: [['Met'], ['Person'], ['Where you met', 'col-opt'], ['Your ask'], ['Contact by'], ['Tags', 'col-opt'], ['']],
  };

  // Optional reach-out deadline: red once it has passed, amber within a week.
  function contactByCell(p) {
    if (!p.contactBy) return h('span', { class: 'by none' }, '—');
    const days = contactByDays(p);
    const status = days < 0 ? 'overdue' : days <= 7 ? 'soon' : 'ok';
    const when = days < 0 ? `${-days}d overdue` : days === 0 ? 'today' : `in ${days}d`;
    return h('span', { class: `by ${status}`, title: `Contact by ${p.contactBy} (${when})` }, shortDate(p.contactBy));
  }

  function prospectRow(p) {
    return h('div', { class: 'row prospect', 'data-id': p.id, style: vtName(p) },
      p.metDate
        ? h('span', { class: 'due met', title: `Contact date: ${p.metDate}` }, shortDate(p.metDate))
        : h('span', { class: 'due notmet', title: "You haven't met yet" }, 'Not met'),
      whoCell(p),
      h('span', { class: 'loc col-opt', title: p.metAt }, p.metAt || '—'),
      h('span', { class: 'ask', title: p.ask }, p.ask || '—'),
      contactByCell(p),
      tagsCell(p),
      h('div', { class: 'actions' },
        h('button', { class: 'ghost promote', title: 'Move to your network', 'aria-label': 'Move to your network', onclick: () => openPromote(p.id) }, ico('arrow-right')),
        h('button', { class: 'ghost', title: 'First-contact ideas & drafts', 'aria-label': 'First-contact ideas & drafts', onclick: () => openIdeas(p.id) }, ico('lightbulb')),
        h('button', { class: 'ghost', title: 'Edit', 'aria-label': 'Edit', onclick: () => openPerson(p.id) }, ico('pencil'))),
    );
  }

  function row(p) {
    if (p.prospect) return prospectRow(p);
    const d = S.dueInfo(p);
    const g = view.sort === 'goal' ? goalView.scores.get(p.id) : null;
    return h('div', { class: 'row', 'data-id': p.id, style: vtName(p) },
      h('span', { class: `due ${d.status}`, title: d.dueDate ? `Next touchpoint: ${d.dueDate}` : 'No touchpoint logged yet' }, d.label),
      h('div', { class: 'who', title: 'Edit', onclick: () => openPerson(p.id) },
        h('span', { class: 'name' }, fullName(p), goalBadge(p)),
        g && g.reason
          ? h('span', { class: 'job reason', title: `${g.reason}\n\n${allRoles(p)}` }, g.reason)
          : h('span', { class: 'job', title: allRoles(p) }, subtitle(p))),
      h('span', { class: 'loc col-opt', title: p.location }, p.location || '—'),
      h('span', { class: 'level', title: `Level ${p.level}: ${S.LEVELS[p.level]}` },
        [1, 2, 3, 4, 5].map(i => h('i', { class: i <= p.level ? 'on' : '' }))),
      h('span', { class: 'rel col-opt', title: p.relationship }, p.relationship || '—'),
      h('span', { class: 'mode' }, p.mode === 'build' ? 'Build' : 'Maintain'),
      tagsCell(p),
      h('div', { class: 'actions' },
        h('button', { class: 'ghost', title: 'Log a touchpoint', 'aria-label': 'Log a touchpoint', onclick: () => openLog(p.id) }, ico('check')),
        h('button', { class: 'ghost', title: 'Ideas & drafts', 'aria-label': 'Ideas & drafts', onclick: () => openIdeas(p.id) }, ico('lightbulb')),
        h('button', { class: 'ghost', title: 'Edit', 'aria-label': 'Edit', onclick: () => openPerson(p.id) }, ico('pencil'))),
    );
  }

  // ---------- goal relevance ----------
  let goalView = { goal: '', scores: new Map() };
  let ranking = false;
  let rankingIds = new Set(); // people being ranked right now (their score shows a placeholder)
  let rankMsg = null; // { text, error }

  // Saved scores that still apply: same goal, and the person's profile hasn't changed since they were scored.
  function computeGoalView() {
    const goal = NT.prompts.goalOf(S.getSettings());
    const r = S.loadGoalRank();
    const scores = new Map();
    if (goal && r.goal === goal) {
      for (const p of people) {
        const e = r.scores[p.id];
        if (e && e.sig === S.hash(NT.prompts.rankSummary(p))) scores.set(p.id, e);
      }
    }
    return { goal, scores };
  }

  function renderGoalBar() {
    const bar = $('#goal-bar');
    const tabPeople = people.filter(inTab); // rank and count only the tab you are on
    bar.hidden = view.sort !== 'goal' || !tabPeople.length;
    if (bar.hidden) return;
    if (!goalView.goal) {
      bar.replaceChildren(
        h('span', { class: 'goal-text' }, 'Add a current goal in Settings to rank people by it.'),
        h('button', { type: 'button', onclick: () => $('#btn-settings').click() }, 'Open Settings'));
      return;
    }
    const ranked = tabPeople.filter(p => goalView.scores.has(p.id)).length;
    const todo = tabPeople.length - ranked;
    const label = !todo ? 'Re-rank all' : ranked ? `Rank ${todo} new or edited` : `Rank ${todo} ${todo === 1 ? 'person' : 'people'}`;
    bar.replaceChildren(
      h('div', { class: 'goal-text', title: goalView.goal }, h('span', { class: 'muted' }, 'Goal: '), goalView.goal),
      h('span', { class: 'muted small goal-count' }, `${ranked} of ${tabPeople.length} ranked`),
      h('button', { type: 'button', class: todo ? 'primary' : null, disabled: ranking, onclick: () => rankGoal(todo ? 'new' : 'all') }, label));
    if (rankMsg) bar.append(h('span', { class: 'small' + (rankMsg.error ? ' error' : '') }, ranking ? h('span', { class: 'spinner' }) : null, rankMsg.text));
  }

  async function rankGoal(which) {
    const me = S.getSettings();
    const goal = NT.prompts.goalOf(me);
    if (!goal || ranking) return;
    const tabPeople = people.filter(inTab);
    const todo = which === 'all' ? tabPeople : tabPeople.filter(p => !goalView.scores.has(p.id));
    if (!todo.length) return;
    ranking = true;
    rankingIds = new Set(todo.map(p => p.id));
    rankMsg = { text: `Ranking ${todo.length} ${todo.length === 1 ? 'person' : 'people'}…` };
    render();
    try {
      const res = await NT.ai.rankByGoal(todo, me, (done, total) => {
        if (total > done && done > 0) { rankMsg = { text: `Ranking… ${done} of ${total}` }; renderGoalBar(); }
      });
      const saved = S.loadGoalRank();
      const scores = saved.goal === goal ? saved.scores : {}; // re-ranking one tab keeps the other tab's scores
      for (const id of Object.keys(scores)) if (!byId(id)) delete scores[id]; // forget deleted people
      // Signed with the profile as it was sent; if it was edited meanwhile, that person shows as unranked.
      for (const p of todo) if (res[p.id]) scores[p.id] = { ...res[p.id], sig: S.hash(NT.prompts.rankSummary(p)) };
      S.saveGoalRank({ goal, scores });
      const missed = todo.filter(p => !res[p.id]).length;
      rankMsg = missed ? { text: `${missed} weren't scored. Click Rank again for them.`, error: true } : null;
      if (!missed) toast(`Ranked ${todo.length} ${todo.length === 1 ? 'person' : 'people'} for your goal`);
    } catch (err) {
      rankMsg = { text: err.message || String(err), error: true };
    }
    ranking = false;
    rankingIds = new Set();
    render();
  }

  function render() {
    goalView = computeGoalView();
    renderGoalBar();
    const potential = view.tab === 'potential';
    const net = network();
    const list = visible();
    const box = $('#list');

    // tabs, list header, and the controls that only apply to one tab
    document.querySelectorAll('.tabs .tab').forEach(t => {
      const on = t.dataset.tab === view.tab;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on);
      const members = t.dataset.tab === 'potential' ? people.filter(p => p.prospect) : net;
      t.querySelector('.tab-count').textContent = members.length;
      // each tab's own overdue count, so you can see which list needs attention
      const late = members.filter(isOverdue).length;
      let badge = t.querySelector('.tab-overdue');
      if (!badge) { badge = h('span', { class: 'tab-overdue' }); t.append(badge); }
      badge.hidden = !late;
      badge.textContent = `${late} overdue`;
    });
    const head = document.querySelector('.list-head');
    head.className = 'list-head' + (potential ? ' prospect' : '');
    head.replaceChildren(...LIST_HEAD[view.tab].map(([t, c]) => h('span', { class: c || null }, t)));
    head.hidden = !list.length;
    filterBtn.hidden = potential;
    $('#btn-add span').textContent = potential ? 'Add potential connection' : 'Add person';

    const tabCount = potential ? people.length - net.length : net.length;
    if (!tabCount) {
      box.replaceChildren(potential
        ? h('div', { class: 'empty' },
            h('h2', {}, 'People you want to meet'),
            h('p', {}, "Add people you just met or haven't met yet: someone you found on LinkedIn, a business card from a career fair, a speaker you want to reach. Note where you met and what you'd like from the connection."),
            h('button', { class: 'primary', onclick: () => openPerson(null, { prospect: true }) }, '+ Add a potential connection'))
        : h('div', { class: 'empty' },
            h('h2', {}, 'Your network starts here'),
            h('p', {}, 'Add the people you want to stay in touch with. Each one gets a touchpoint schedule and AI-suggested ways to connect.'),
            h('button', { class: 'primary', onclick: () => openPerson() }, '+ Add your first person')));
    } else if (!list.length) {
      box.replaceChildren(h('div', { class: 'empty' }, h('p', {}, 'No one matches that search or filter.')));
    } else {
      box.replaceChildren(...list.map(row));
      fitAllTags();
    }
  }

  // Show as many whole tags as fit in the column, then "+N" (hover it to see the rest).
  function fitTags(cell) {
    const tags = [...cell.querySelectorAll('.tag[data-t]')];
    const more = cell.querySelector('.more');
    if (!more) return;
    tags.forEach(t => (t.hidden = false));
    more.hidden = true;
    cell.classList.remove('squeeze');
    if (!cell.clientWidth) return; // column hidden on narrow screens
    let shown = tags.length;
    while (cell.scrollWidth > cell.clientWidth + 1 && shown > 1) {
      tags[--shown].hidden = true;
      more.hidden = false;
      more.textContent = `+${tags.length - shown}`;
    }
    more.dataset.rest = tags.slice(shown).map(t => t.dataset.t).join(','); // shown in a popover on hover (tags never contain commas)
    more.setAttribute('aria-label', `${tags.length - shown} more tags: ${tags.slice(shown).map(t => t.dataset.t).join(', ')}`);
    // A single tag that's still too long gets an ellipsis instead of being clipped.
    if (cell.scrollWidth > cell.clientWidth + 1) cell.classList.add('squeeze');
  }
  function fitAllTags() { document.querySelectorAll('#list .tags').forEach(fitTags); }

  // Hovering (or focusing) a "+N" shows the hidden tags in a small popover; click one to filter by it.
  // It lives in <body> so the clipped table cell can't cut it off, and it grows from 90% like the menus.
  const tagPop = h('div', { class: 'tag-pop', id: 'tag-pop', role: 'tooltip', hidden: true });
  document.body.append(tagPop);
  let tagPopTimer, tagPopClosing, tagPopFor = null;
  function showTagPop(more) {
    clearTimeout(tagPopTimer);
    clearTimeout(tagPopClosing);
    tagPop.classList.remove('closing');
    if (tagPopFor === more && !tagPop.hidden) return;
    const rest = (more.dataset.rest || '').split(',').filter(Boolean);
    if (!rest.length) return;
    tagPopFor = more;
    tagPop.replaceChildren(...rest.map(t => h('span', {
      class: 'tag', role: 'button', tabindex: '0', title: `Filter by #${t}`,
      onclick: () => { hideTagPop(true); setQuery('#' + t); },
      onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } },
    }, t)));
    tagPop.hidden = false;
    const r = more.getBoundingClientRect();
    tagPop.style.top = (r.bottom + 6) + 'px';
    tagPop.style.left = Math.max(8, Math.min(r.left - 8, window.innerWidth - tagPop.offsetWidth - 8)) + 'px';
    more.setAttribute('aria-describedby', 'tag-pop');
  }
  function hideTagPop(now = false) {
    clearTimeout(tagPopTimer);
    if (tagPop.hidden) return;
    tagPopFor?.removeAttribute('aria-describedby');
    tagPopFor = null;
    if (now || !motionOK()) { tagPop.hidden = true; tagPop.classList.remove('closing'); return; }
    tagPop.classList.add('closing');
    clearTimeout(tagPopClosing);
    tagPopClosing = setTimeout(() => { tagPop.hidden = true; tagPop.classList.remove('closing'); }, 120);
  }
  const hideTagPopSoon = () => { clearTimeout(tagPopTimer); tagPopTimer = setTimeout(hideTagPop, 180); }; // time to reach the popover
  const moreOf = e => e.target.closest?.('#list .tag.more');
  $('#list').addEventListener('pointerover', e => { const m = moreOf(e); if (m) showTagPop(m); });
  $('#list').addEventListener('pointerout', e => { if (moreOf(e)) hideTagPopSoon(); });
  $('#list').addEventListener('focusin', e => { const m = moreOf(e); if (m) showTagPop(m); });
  $('#list').addEventListener('focusout', e => { if (moreOf(e) && !tagPop.contains(e.relatedTarget)) hideTagPopSoon(); });
  tagPop.addEventListener('pointerenter', () => clearTimeout(tagPopTimer));
  tagPop.addEventListener('pointerleave', hideTagPopSoon);
  tagPop.addEventListener('focusout', e => { if (!tagPop.contains(e.relatedTarget)) hideTagPopSoon(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !tagPop.hidden) hideTagPop(true); });
  document.addEventListener('scroll', () => hideTagPop(true), true);
  let fitFrame;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(fitFrame);
    fitFrame = requestAnimationFrame(fitAllTags);
  });

  function setQuery(q) { view.query = q; $('#search').value = q; render(); }

  // ---------- touchpoints ----------
  const dlgLog = $('#dlg-log');
  const fl = $('#form-log');
  let logCtx = null; // { id, onDone }

  // Opens the "what was it + notes" dialog. Used by ✓ in the list, the profile, and "Sent" in the ideas dialog.
  function openLog(id, { type = '', onDone } = {}) {
    const p = byId(id);
    if (!p) return;
    logCtx = { id, onDone };
    fl.reset();
    $('#log-title').textContent = `Log touchpoint with ${p.firstName}`;
    fl.elements.type.value = type;
    fl.elements.date.value = S.todayISO();
    fl.elements.date.max = S.todayISO();
    dlgLog.showModal();
    (type ? fl.elements.note : fl.elements.type).focus();
  }

  fl.addEventListener('submit', e => {
    e.preventDefault();
    const p = byId(logCtx?.id);
    if (!p) return dlgLog.close();
    const entry = { id: S.uid(), date: fl.elements.date.value, type: fl.elements.type.value.trim(), note: fl.elements.note.value.trim() };
    const toProfile = fl.elements.toProfile.checked && entry.note;
    const prev = { lastTouch: p.lastTouch, history: [...p.history], notes: p.notes };
    p.history = [...p.history, entry].sort((a, b) => a.date.localeCompare(b.date)).slice(-50);
    if (!p.lastTouch || entry.date > p.lastTouch) p.lastTouch = entry.date;
    if (toProfile) p.notes = [p.notes, entry.note].filter(Boolean).join('\n');
    p.updatedAt = new Date().toISOString();
    persistAnimated();
    flashRow(p.id);
    // Keep an open edit dialog in sync without discarding unsaved edits in it.
    if (dlgPerson.open && editingId === p.id) {
      if (!fp.lastTouch.value || entry.date > fp.lastTouch.value) fp.lastTouch.value = entry.date;
      if (toProfile) fp.notes.value = [fp.notes.value.trim(), entry.note].filter(Boolean).join('\n');
    }
    refreshTouchViews(p);
    dlgLog.close();
    const done = logCtx.onDone;
    logCtx = null;
    if (done) done();
    toast(`Logged ${entry.type.toLowerCase()} with ${p.firstName}`, {
      label: 'Undo',
      fn: () => { Object.assign(p, prev); persistAnimated(); syncPersonForm(p); refreshTouchViews(p); flashRow(p.id); },
    });
  });

  function deleteTouch(p, entryId) {
    const entry = p.history.find(x => x.id === entryId);
    if (!entry) return;
    const prev = { lastTouch: p.lastTouch, history: [...p.history] };
    p.history = p.history.filter(x => x.id !== entryId);
    // If this was the latest touchpoint, fall back to the latest remaining one.
    if (entry.date === p.lastTouch && p.history.length) p.lastTouch = p.history[p.history.length - 1].date;
    persist();
    syncPersonForm(p);
    refreshTouchViews(p);
    toast('Touchpoint deleted', {
      label: 'Undo',
      fn: () => { Object.assign(p, prev); persist(); syncPersonForm(p); refreshTouchViews(p); },
    });
  }

  function syncPersonForm(p) {
    if (dlgPerson.open && editingId === p.id) fp.lastTouch.value = p.lastTouch || '';
  }
  function refreshTouchViews(p) {
    if (dlgPerson.open && editingId === p.id) renderTimeline(p);
    if (dlgIdeas.open && ideasState.id === p.id) renderHistory(p);
  }

  function renderTimeline(p) {
    $('#person-touches').hidden = false;
    const items = [...p.history].reverse().map(x =>
      h('li', {},
        h('span', { class: 'd', title: x.date }, shortDate(x.date)),
        h('span', { class: 't' }, x.type),
        h('button', { type: 'button', class: 'ghost x', title: 'Delete this touchpoint', 'aria-label': 'Delete this touchpoint', onclick: () => deleteTouch(p, x.id) }, ico('x', { size: 14 })),
        x.note ? h('span', { class: 'n' }, x.note) : null));
    $('#person-touch-list').replaceChildren(...(items.length ? items
      : [h('li', {}, h('span', { class: 'empty-t' }, 'No touchpoints logged yet.'))]));
  }

  // ---------- add / edit dialog ----------
  const dlgPerson = $('#dlg-person');
  const fp = $('#form-person');
  let editingId = null;
  const PRESETS = ['14', '30', '60', '90', '180', '365'];

  function updateLevelHint() {
    const v = fp.querySelector('input[name=level]:checked')?.value || 3;
    $('#level-hint').textContent = `${v} — ${S.LEVELS[v]}`;
  }
  function updateFreqCustom() {
    const custom = fp.frequencyPreset.value === 'custom';
    fp.frequencyCustom.hidden = !custom;
    fp.frequencyCustom.required = custom;
  }

  // ---------- repeatable rows (work, student orgs) ----------
  // The first row is always there. "+ Add another …" adds a row (up to `max`); added rows get an × to remove them.
  const JOB_FIELDS = (title, company) => [['title', 'Job title', title], ['company', 'Company / org', company]];
  const ORG_FIELDS = [['name', 'Organization', 'ACM'], ['role', 'Leadership position', 'President (blank = member)']];
  const REPEAT = {
    jobs: { box: '#jobs-rows', max: 3, add: 'Add another role', fields: JOB_FIELDS('Professor of CS', 'UT Knoxville') },
    orgs: { box: '#orgs-rows', max: 3, add: 'Add another organization', fields: ORG_FIELDS },
    myJobs: { box: '#my-jobs-rows', max: 3, add: 'Add another role', fields: JOB_FIELDS('Research Assistant', 'Oak Ridge National Laboratory') },
    myOrgs: { box: '#my-orgs-rows', max: 3, add: 'Add another organization', fields: ORG_FIELDS },
  };

  function repeatRow(cfg, val = {}, removable = false) {
    const row = h('div', { class: 'repeat-row' },
      cfg.fields.map(([k, label, ph]) => h('input', { 'data-k': k, 'aria-label': label, placeholder: ph, value: val[k] || '' })),
      removable
        ? h('button', { type: 'button', class: 'ghost row-x', title: 'Remove', 'aria-label': 'Remove this row', onclick: () => removeRow(cfg, row) }, ico('x', { size: 14 }))
        : null);
    return row;
  }
  function updateAddBtn(cfg) { cfg.addBtn.hidden = $(cfg.box).children.length >= cfg.max; }
  function addRow(cfg) {
    const box = $(cfg.box);
    if (box.children.length >= cfg.max) return;
    const row = repeatRow(cfg, {}, true);
    box.append(row);
    updateAddBtn(cfg);
    row.querySelector('input').focus();
  }
  function removeRow(cfg, row) {
    row.remove();
    updateAddBtn(cfg);
    cfg.addBtn.focus();
  }
  function fillRepeat(cfg, items) {
    const list = (items || []).slice(0, cfg.max);
    if (!list.length) list.push({});
    $(cfg.box).replaceChildren(...list.map((v, i) => repeatRow(cfg, v, i > 0)));
    updateAddBtn(cfg);
  }
  function readRepeat(cfg) {
    return [...$(cfg.box).children]
      .map(r => Object.fromEntries([...r.querySelectorAll('input')].map(i => [i.dataset.k, i.value.trim()])))
      .filter(o => Object.values(o).some(Boolean));
  }
  for (const cfg of Object.values(REPEAT)) {
    cfg.addBtn = h('button', { type: 'button', class: 'add-row', onclick: () => addRow(cfg) }, ico('plus', { size: 14 }), h('span', {}, cfg.add));
    $(cfg.box).after(cfg.addBtn);
  }

  // A potential connection uses the same form with Where you met / Contact date / Your ask instead of the
  // touchpoint schedule, level, Build/Maintain, interests and touchpoints. Hidden fields keep their values.
  let editingProspect = false;
  function setFormKind(prospect) {
    editingProspect = prospect;
    fp.querySelectorAll('.net-only').forEach(el => (el.hidden = prospect));
    fp.querySelectorAll('.prospect-only').forEach(el => (el.hidden = !prospect));
  }

  const submitBtn = fp.querySelector('button[type=submit]');
  function openPerson(id, { prospect = false } = {}) {
    editingId = id || null;
    const p = id ? byId(id) : null;
    fp.reset();
    promoting = null;
    submitBtn.textContent = 'Save';
    const isProspect = p ? p.prospect : prospect;
    setFormKind(isProspect);
    $('#person-title').textContent = p ? `Edit ${fullName(p)}` : isProspect ? 'Add potential connection' : 'Add person';
    $('#btn-delete').hidden = !p;
    $('#btn-promote').hidden = !(p && isProspect);
    const v = p || { level: 3, mode: 'build', frequencyDays: 90, lastTouch: isProspect ? '' : S.todayISO(), tags: [] };
    for (const k of ['firstName', 'lastName', 'location', 'email', 'phone', 'linkedin', 'relationship', 'lastTouch', 'interests', 'notes', 'metAt', 'metDate', 'contactBy', 'ask']) {
      fp.elements[k].value = v[k] || '';
    }
    fp.elements.metDate.max = S.todayISO();
    fillRepeat(REPEAT.jobs, v.jobs);
    fillRepeat(REPEAT.orgs, v.orgs);
    fp.elements.university.value = v.university || '';
    fp.elements.major.value = v.major || '';
    fp.elements.student.checked = !!v.student;
    updateStudentFields();
    fp.tags.value = (v.tags || []).join(', ');
    fp.querySelector(`input[name=level][value="${v.level || 3}"]`).checked = true; // potential = level 0 (no radio)
    fp.querySelector(`input[name=mode][value="${v.mode}"]`).checked = true;
    const f = String(v.frequencyDays);
    fp.frequencyPreset.value = PRESETS.includes(f) ? f : 'custom';
    fp.frequencyCustom.value = PRESETS.includes(f) ? '' : f;
    updateFreqCustom();
    updateLevelHint();
    if (p && !isProspect) renderTimeline(p);
    else $('#person-touches').hidden = true;
    dlgPerson.showModal();
    fp.firstName.focus();
  }

  // University, major and student orgs only show for students. Unchecking hides them without erasing them,
  // so checking it again brings them back; while unchecked they aren't shown in the list or sent to the AI.
  function updateStudentFields() { $('#student-fields').hidden = !fp.elements.student.checked; }

  fp.addEventListener('change', e => {
    if (e.target.name === 'student') updateStudentFields();
    if (e.target.name === 'level') updateLevelHint();
    if (e.target.name === 'frequencyPreset') updateFreqCustom();
  });

  fp.addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(fp);
    const raw = Object.fromEntries(fd.entries());
    raw.frequencyDays = raw.frequencyPreset === 'custom' ? raw.frequencyCustom : raw.frequencyPreset;
    raw.jobs = readRepeat(REPEAT.jobs);
    raw.orgs = readRepeat(REPEAT.orgs);
    raw.student = fp.elements.student.checked;
    raw.prospect = editingProspect;
    const existing = editingId ? byId(editingId) : null;
    if (existing) {
      raw.id = existing.id; raw.createdAt = existing.createdAt; raw.history = existing.history;
    }
    if (editingProspect) raw.lastTouch = ''; // no touchpoint schedule until they're moved to the network
    const p = S.normalize(raw);
    if (!p) return;
    if (existing) people[people.indexOf(existing)] = p;
    else people.push(p);
    dlgPerson.close();
    persistAnimated();
    flashRow(p.id);
    if (promoting && existing) {
      const before = promoting;
      promoting = null;
      toast(`Moved ${p.firstName} to your network`, {
        label: 'Undo',
        fn: () => {
          const i = people.findIndex(x => x.id === before.id);
          if (i < 0) return;
          people[i] = S.normalize(before);
          persistAnimated();
        },
      });
    } else {
      toast(existing ? 'Saved' : `Added ${p.firstName}`);
    }
  });

  $('#btn-person-log').addEventListener('click', () => openLog(editingId));

  // Potential → Network. The form switches to the full network version (level, touchpoint frequency, last
  // touchpoint, Build/Maintain, interests) with starting values filled in, and its button reads "Move to network".
  // Nothing changes until that's clicked; Cancel leaves them in Potential connections.
  let promoting = null; // the prospect as it was before the move, for Undo
  function enterPromote() {
    const p = byId(editingId);
    if (!p || !p.prospect) return;
    promoting = { ...p };
    setFormKind(false); // shows the network fields, hides Where you met / Contact date / ask (their values are kept)
    $('#person-title').textContent = `Move ${fullName(p)} to your network`;
    $('#btn-delete').hidden = true;
    $('#person-touches').hidden = true;
    submitBtn.textContent = 'Move to network';
    // Starting values: a new connection, touchpoint clock starting at the day you met (or today).
    fp.querySelector('input[name=level][value="1"]').checked = true;
    fp.querySelector('input[name=mode][value="build"]').checked = true;
    fp.elements.lastTouch.value = p.metDate || S.todayISO();
    fp.frequencyPreset.value = '90';
    fp.frequencyCustom.value = '';
    updateFreqCustom();
    updateLevelHint();
    fp.querySelector('input[name=level]:checked').focus();
  }
  function openPromote(id) {
    openPerson(id);
    enterPromote();
  }
  // From the potential connection's edit form: keeps any edits typed so far.
  $('#btn-promote').addEventListener('click', enterPromote);

  // ---------- fill a profile from a LinkedIn PDF ----------
  // On LinkedIn: open their profile → More (⋯ next to Message) → Save to PDF. The PDF is read here in the browser (pdf.js, same
  // loader as the resume upload) and parsed by js/linkedin.js; nothing is sent anywhere. A preview lets you pick
  // what to fill into the open form, and nothing is saved until the form's own Save.
  const dlgLi = $('#dlg-li');
  const fli = $('#form-li');
  let liData = null;

  async function pdfLayout(file) {
    const pdfjs = await loadPdfJs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let i = 1; i <= Math.min(doc.numPages, 10); i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      pages.push({
        width: page.getViewport({ scale: 1 }).width,
        items: tc.items.map(it => ({ x: it.transform[4], y: it.transform[5], size: it.height, str: it.str })),
      });
    }
    return pages;
  }

  $('#li-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const btn = $('#btn-autofill'), label = btn.querySelector('span');
    btn.disabled = true;
    label.textContent = 'Reading PDF…';
    try {
      const data = NT.linkedin.parse(await pdfLayout(file));
      if (!data) throw new Error("That doesn't look like a LinkedIn profile PDF. On their LinkedIn profile, click More (the ⋯ next to Message), then Save to PDF.");
      liData = data;
      openLiPreview(data);
    } catch (err) {
      toast(err.message || String(err));
    } finally {
      btn.disabled = false;
      label.textContent = 'Autofill';
    }
  });

  const MON = { january: 'Jan', february: 'Feb', march: 'Mar', april: 'Apr', may: 'May', june: 'Jun', july: 'Jul', august: 'Aug', september: 'Sep', october: 'Oct', november: 'Nov', december: 'Dec' };
  const shortMonth = s => (s || '').replace(/\b([A-Za-z]+)\b/, w => MON[w.toLowerCase()] || w);
  const span = (a, b) => [shortMonth(a), shortMonth(b)].filter(Boolean).join(' – ');

  function liNotes(d) {
    const pastEdu = d.education.filter(x => !x.current)
      .map(x => `${[x.degree, x.field].filter(Boolean).join(', ')}${x.degree || x.field ? ' — ' : ''}${x.school}${x.end ? ` (${x.end.replace(/^\D+/, '')})` : ''}`);
    const earlier = d.experience.filter(x => !x.current).slice(0, 4).map(x => `${x.title} at ${x.company} (${span(x.start, x.end)})`);
    return [
      `From LinkedIn (${S.todayISO()}):`,
      d.headline ? `Headline: ${d.headline}` : null,
      d.skills.length ? `Top skills: ${d.skills.join(', ')}` : null,
      d.summary ? `About: ${d.summary.length > 500 ? d.summary.slice(0, 500) + '…' : d.summary}` : null,
      earlier.length ? `Earlier roles: ${earlier.join('; ')}` : null,
      pastEdu.length ? `Education: ${pastEdu.join('; ')}` : null,
      d.certifications.length ? `Certifications: ${d.certifications.join(', ')}` : null,
      d.languages.length ? `Languages: ${d.languages.join(', ')}` : null,
    ].filter(Boolean).join('\n');
  }

  function openLiPreview(d) {
    const box = $('#li-fields');
    box.replaceChildren();
    // Shared by the LinkedIn PDF and business card readers: `d.source` names it, `d.notesText` overrides the notes.
    $('#li-title').textContent = `From ${d.source || 'LinkedIn'}: ${d.fullName}`;
    const cur = k => (fp.elements[k].value || '').trim();

    // A simple field: ticked when the form's field is empty; unticked (showing what's there now) when it differs;
    // left out when it already matches.
    function fieldRow(key, label, value, current) {
      if (!value) return;
      if (current && current.toLowerCase() === value.toLowerCase()) return;
      box.append(h('label', { class: 'li-row' },
        h('input', { type: 'checkbox', name: key, checked: !current }),
        h('span', { class: 'li-label' }, label),
        h('span', { class: 'li-value' }, value,
          current ? h('small', { class: 'muted li-now' }, `Replaces: ${current}`) : null)));
    }

    fieldRow('name', 'Name', [d.firstName, d.lastName].filter(Boolean).join(' '), [cur('firstName'), cur('lastName')].filter(Boolean).join(' '));
    fieldRow('location', 'Location', d.location, cur('location'));
    fieldRow('email', 'Email', d.email, cur('email'));
    fieldRow('phone', 'Phone', d.phone, cur('phone'));
    fieldRow('linkedin', 'LinkedIn URL', d.linkedin, cur('linkedin'));
    // A business card usually means you just met: offer today as the contact date for a potential connection.
    if (d.contactDate && editingProspect) fieldRow('metDate', 'Contact date', d.contactDate, cur('metDate'));

    // Work: pick up to 3 roles; current ones are ticked when the form has no work yet.
    if (d.experience.length) {
      const existing = readRepeat(REPEAT.jobs);
      const anyCurrent = d.experience.some(x => x.current);
      const group = h('fieldset', { class: 'li-group' },
        h('legend', {}, 'Work ', h('small', { class: 'muted' },
          existing.length ? `— ticking any replaces the ${existing.length} work row${existing.length > 1 ? 's' : ''} you have now` : '— up to 3')));
      d.experience.forEach((x, i) => {
        const tick = !existing.length && (anyCurrent ? x.current : i === 0);
        group.append(h('label', { class: 'li-row' },
          h('input', { type: 'checkbox', name: 'job', value: i, checked: tick }),
          h('span', { class: 'li-value' }, `${x.title}${x.company ? ` at ${x.company}` : ''}`,
            h('small', { class: 'muted li-now' }, [span(x.start, x.end), x.current ? 'current' : ''].filter(Boolean).join(' · ')))));
      });
      group.addEventListener('change', e => {
        if (e.target.name !== 'job') return;
        const on = group.querySelectorAll('input[name=job]:checked');
        if (on.length > 3) { e.target.checked = false; toast('Up to 3 work roles'); }
      });
      // Keep ticked jobs within the limit even if more than 3 are current.
      [...group.querySelectorAll('input[name=job]:checked')].slice(3).forEach(c => (c.checked = false));
      box.append(group);
    }

    // Student: from an education entry that hasn't finished yet.
    const studying = d.education.find(x => x.current);
    if (studying) {
      const already = fp.elements.student.checked && cur('university') && cur('major');
      box.append(h('label', { class: 'li-row' },
        h('input', { type: 'checkbox', name: 'student', checked: !already }),
        h('span', { class: 'li-label' }, 'Student'),
        h('span', { class: 'li-value' }, [studying.field, studying.school].filter(Boolean).join(' at '),
          h('small', { class: 'muted li-now' }, [studying.degree, studying.end ? `until ${shortMonth(studying.end)}` : ''].filter(Boolean).join(' · ')))));
    }

    // Notes: headline, skills, about, earlier roles and past education, appended to what's there.
    const notes = d.notesText ?? liNotes(d);
    if (notes.split('\n').length > 1) {
      const key = d.headline || d.notesKey;
      const dup = key && fp.elements.notes.value.includes(key);
      box.append(h('label', { class: 'li-row li-notes' },
        h('input', { type: 'checkbox', name: 'notes', checked: !dup }),
        h('span', { class: 'li-label' }, 'Add to notes'),
        h('span', { class: 'li-value' }, h('pre', { class: 'li-pre' }, notes))));
    }

    if (!box.children.length) {
      box.append(h('p', { class: 'muted' }, `Everything ${d.source === 'business card' ? 'on this card' : 'in this PDF'} is already on the profile.`));
    }
    dlgLi.showModal();
  }

  fli.addEventListener('submit', e => {
    e.preventDefault();
    const d = liData;
    if (!d) return dlgLi.close();
    const on = name => fli.querySelector(`input[name="${name}"]`)?.checked;
    const filled = [];
    if (on('name')) { fp.elements.firstName.value = d.firstName; fp.elements.lastName.value = d.lastName; filled.push('name'); }
    for (const k of ['location', 'email', 'phone', 'linkedin']) if (on(k)) { fp.elements[k].value = d[k]; filled.push(k === 'linkedin' ? 'LinkedIn URL' : k); }
    if (on('metDate')) { fp.elements.metDate.value = d.contactDate; filled.push('contact date'); }
    const jobs = [...fli.querySelectorAll('input[name=job]:checked')].map(c => d.experience[Number(c.value)]).slice(0, 3);
    if (jobs.length) { fillRepeat(REPEAT.jobs, jobs.map(x => ({ title: x.title, company: x.company }))); filled.push('work'); }
    if (on('student')) {
      const s = d.education.find(x => x.current);
      fp.elements.student.checked = true;
      fp.elements.university.value = s.school;
      if (s.field) fp.elements.major.value = s.field;
      updateStudentFields();
      filled.push('student details');
    }
    if (on('notes')) {
      const n = fp.elements.notes;
      n.value = (n.value.trim() ? n.value.trim() + '\n\n' : '') + (d.notesText ?? liNotes(d));
      filled.push('notes');
    }
    dlgLi.close();
    liData = null;
    toast(filled.length ? `Filled in ${filled.join(', ')}. Check it, then Save.` : 'Nothing filled in');
  });

  // ---------- scan a business card ----------
  // Shows a live camera (an iPhone through Camo shows up as a normal webcam), captures one frame, and has Claude
  // read it. The result goes into the same preview as the LinkedIn PDF, so nothing is filled in without a look.
  const dlgCam = $('#dlg-cam');
  const camVideo = $('#cam-video'), camStill = $('#cam-still'), camSel = $('#cam-select');
  const CAM_KEY = 'nt.camera.v1'; // the camera you picked last time (this browser only)
  const MAX_EDGE = 1568;          // Claude's recommended long edge; bigger only costs more
  let camStream = null, camShot = null, camReading = false;

  const savedCam = () => { try { return localStorage.getItem(CAM_KEY) || ''; } catch { return ''; } };
  const saveCam = id => { try { id ? localStorage.setItem(CAM_KEY, id) : localStorage.removeItem(CAM_KEY); } catch {} };

  function camStatus(msg = '', { error = false, busy = false } = {}) {
    const el = $('#cam-status');
    el.replaceChildren();
    el.classList.toggle('error', error);
    if (error) nudge(el);
    if (busy) el.append(h('span', { class: 'spinner' }));
    if (msg) el.append(msg);
  }
  function camMessage(msg) { const el = $('#cam-empty'); el.hidden = !msg; el.textContent = msg || ''; }
  function camMode(still) {
    camVideo.hidden = still;
    camStill.hidden = !still;
    $('.cam-guide').hidden = still;
    $('#btn-cam-capture').hidden = still;
    $('#btn-cam-retake').hidden = !still;
    $('#btn-cam-read').hidden = !still;
  }
  function stopCam() {
    if (camStream) camStream.getTracks().forEach(t => t.stop());
    camStream = null;
    camVideo.srcObject = null;
  }

  async function startCam(deviceId) {
    stopCam();
    camMessage('');
    if (!navigator.mediaDevices?.getUserMedia) {
      camMessage("This browser won't open a camera for this page. Use Choose photo… instead.");
      return;
    }
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
    } catch (err) {
      if (deviceId) { saveCam(''); return startCam(); } // the saved camera isn't connected right now
      camMessage(err.name === 'NotAllowedError'
        ? 'Camera access is blocked. Allow it with the camera icon in the address bar, then reopen this window. Or use Choose photo….'
        : err.name === 'NotFoundError'
          ? 'No camera found. Open Camo on your iPhone and Camo Studio on this laptop, then reopen this window.'
          : `Couldn't start the camera: ${err.message || err.name}`);
      return;
    }
    if (!dlgCam.open) { stopCam(); return; } // closed while the camera was starting
    camVideo.srcObject = camStream;
    // Camera names are only available after permission is granted, so list them now.
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    const active = camStream.getVideoTracks()[0]?.getSettings().deviceId || '';
    camSel.replaceChildren(...cams.map((c, i) => h('option', { value: c.deviceId }, c.label || `Camera ${i + 1}`)));
    camSel.value = active;
    // First time (nothing picked yet): prefer a phone camera over the laptop webcam. An iPhone shows up through
    // Camo; an Android phone through Windows Phone Link's connected camera, which Windows usually names
    // "Windows Virtual Camera". Whatever you pick in the list is remembered, so other names still work.
    if (!deviceId) {
      const phone = cams.find(c => /camo/i.test(c.label)) ||
        cams.find(c => /windows virtual camera|phone link|connected camera/i.test(c.label));
      if (phone && phone.deviceId !== active) return startCam(phone.deviceId);
    }
  }

  // Draws a video frame or image onto a canvas no bigger than MAX_EDGE and returns a JPEG data URL.
  function toJpeg(source, w, hgt) {
    const scale = Math.min(1, MAX_EDGE / Math.max(w, hgt));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(hgt * scale);
    c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.9);
  }
  function useShot(dataUrl) {
    camShot = dataUrl.split(',')[1];
    camStill.src = dataUrl;
    camMode(true);
    camStatus('Check that the text is sharp, then click Read card.');
    $('#btn-cam-read').focus();
  }
  function capture() {
    if (!camVideo.videoWidth) { camStatus("The camera isn't ready yet.", { error: true }); return; }
    useShot(toJpeg(camVideo, camVideo.videoWidth, camVideo.videoHeight));
  }
  function useImageFile(file) {
    if (!file || !/^image\//.test(file.type)) { camStatus('That file isn\'t an image.', { error: true }); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { useShot(toJpeg(img, img.naturalWidth, img.naturalHeight)); URL.revokeObjectURL(url); };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      camStatus("Couldn't open that image. iPhone HEIC photos need to be saved as JPG first.", { error: true });
    };
    img.src = url;
  }

  // Business card -> the shared preview's data shape.
  function cardToData(c) {
    const li = (c.linkedin || '').trim();
    const linkedin = /linkedin\.com\//i.test(li) ? 'https://' + li.replace(/^https?:\/\//i, '') : /^in\/[\w-]+\/?$/i.test(li) ? `https://www.linkedin.com/${li}` : '';
    const notesText = [
      `From business card (${S.todayISO()}):`,
      c.department ? `Department: ${c.department}` : null,
      c.website ? `Website: ${c.website}` : null,
      c.address ? `Address: ${c.address}` : null,
      c.otherPhones ? `Other numbers: ${c.otherPhones}` : null,
      c.otherText ? `Also on the card: ${c.otherText}` : null,
    ].filter(Boolean).join('\n');
    return {
      source: 'business card',
      fullName: [c.firstName, c.lastName].filter(Boolean).join(' ') || 'business card',
      firstName: c.firstName, lastName: c.lastName,
      location: [c.city, c.state].filter(Boolean).join(', '),
      email: c.email, phone: c.phone, linkedin,
      experience: c.title || c.company ? [{ title: c.title, company: c.company, start: '', end: '', current: true }] : [],
      education: [],
      notesText,
      notesKey: c.website || c.address || '',
      contactDate: S.todayISO(),
    };
  }

  async function readCard() {
    if (!camShot || camReading) return;
    camReading = true;
    $('#btn-cam-read').disabled = $('#btn-cam-retake').disabled = true;
    camStatus('Reading the card…', { busy: true });
    try {
      const card = await NT.ai.readBusinessCard(camShot);
      if (!card.isBusinessCard) throw new Error("Couldn't read a business card in that photo. Retake it closer, flat, and without glare.");
      liData = cardToData(card);
      dlgCam.close();
      openLiPreview(liData);
    } catch (err) {
      camStatus(err.message || String(err), { error: true });
    } finally {
      camReading = false;
      $('#btn-cam-read').disabled = $('#btn-cam-retake').disabled = false;
    }
  }

  function openScan() {
    camShot = null;
    camMode(false);
    camStatus('Hold the card inside the frame, then Capture (or press Space).');
    dlgCam.showModal();
    startCam(savedCam());
  }
  menuButton($('#btn-autofill'), [
    { icon: 'camera', label: 'Scan business card', hint: 'Laptop webcam or phone camera', onSelect: openScan },
    { icon: 'file-text', label: 'From LinkedIn PDF', hint: 'On their profile: More → Save to PDF', onSelect: () => $('#li-file').click() },
  ], { hover: true });
  themedSelect(camSel);
  camSel.addEventListener('change', () => { saveCam(camSel.value); camMode(false); startCam(camSel.value); });
  $('#btn-cam-capture').addEventListener('click', capture);
  $('#btn-cam-retake').addEventListener('click', () => {
    camShot = null;
    camMode(false);
    camStatus('Hold the card inside the frame, then Capture (or press Space).');
    if (!camStream) startCam(savedCam());
  });
  $('#btn-cam-read').addEventListener('click', readCard);
  $('#btn-cam-file').addEventListener('click', () => $('#cam-file').click());
  $('#cam-file').addEventListener('change', e => { useImageFile(e.target.files[0]); e.target.value = ''; });
  dlgCam.addEventListener('keydown', e => {
    if (e.key === ' ' && !camVideo.hidden && !e.target.closest('select, .select-btn, input')) { e.preventDefault(); capture(); }
  });
  document.addEventListener('paste', e => { // paste a photo (e.g. copied from Photos) while the window is open
    if (!dlgCam.open) return;
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); useImageFile(item.getAsFile()); }
  });
  dlgCam.addEventListener('close', () => { stopCam(); camShot = null; });

  $('#btn-delete').addEventListener('click', () => {
    const p = byId(editingId);
    if (!p) return;
    const idx = people.indexOf(p);
    people.splice(idx, 1);
    dlgPerson.close();
    persistAnimated();
    toast(`Deleted ${fullName(p)}`, { label: 'Undo', fn: () => { people.splice(idx, 0, p); persistAnimated(); flashRow(p.id); } });
  });

  // ---------- ideas & drafts dialog ----------
  const dlgIdeas = $('#dlg-ideas');
  // options: real events/places found by web search for the chosen idea (optionsFor = which idea they belong to).
  const ideasState = { id: null, ideas: [], selected: null, seen: [], options: [], note: '', option: null, optionsFor: null };

  function currentMode() { return dlgIdeas.querySelector('input[name=ideasMode]:checked').value; }
  function chosenIdea() {
    const custom = $('#ideas-custom').value.trim();
    if (custom) return custom;
    return ideasState.selected != null ? ideasState.ideas[ideasState.selected] : null;
  }

  // "Copy prompt" is the way to use claude.ai without an API key; with a key saved, the buttons only add noise.
  function updateCopyPrompts() {
    const hasKey = !!S.getSettings().apiKey;
    for (const id of ['#btn-copy-ideas-prompt', '#btn-copy-options-prompt', '#btn-copy-draft-prompt']) $(id).hidden = hasKey;
  }

  function openIdeas(id) {
    const p = byId(id);
    if (!p) return;
    ideasState.id = id; ideasState.ideas = []; ideasState.selected = null;
    ideasState.seen = []; // ideas shown since opening; cleared each time the dialog opens
    $('#btn-gen-ideas').textContent = 'Suggest ideas';
    $('#ideas-name').textContent = fullName(p);
    const d = S.dueInfo(p);
    $('#ideas-sub').textContent = (p.prospect
      ? [p.jobs.map(j => S.jobLabel(j)).join(' & '), 'Potential connection',
         p.metAt ? `met at ${p.metAt}` : null, p.metDate ? `on ${p.metDate}` : "haven't met"]
      : [p.jobs.map(j => S.jobLabel(j)).join(' & '), p.relationship, `Level ${p.level}`,
         `last touch ${S.sinceLabel(p)}`, d.label.toLowerCase()]
    ).filter(Boolean).join(' · ');
    // Potential connections only get first-contact ideas: no Build/Maintain choice and no touchpoint logging yet.
    $('#ideas-mode').hidden = p.prospect;
    $('#btn-log-sent').hidden = p.prospect;
    dlgIdeas.querySelector(`input[name=ideasMode][value="${p.prospect ? 'build' : p.mode}"]`).checked = true;
    $('#ideas-focus').value = '';
    $('#ideas-custom').value = '';
    $('#ideas-list').replaceChildren();
    $('#ideas-status').replaceChildren();
    clearOptions();
    $('#options-box').hidden = true;
    $('#draft-status').replaceChildren();
    $('#draft-out').hidden = true;
    $('#draft-subject').value = '';
    $('#draft-body').value = '';
    $('#draft-examples-text').value = '';
    $('#draft-examples').open = false;
    $('#draft-tone').value = defaultTone(p);
    updateExamplesSource();
    renderHistory(p);
    updateCopyPrompts();
    dlgIdeas.showModal();
  }

  // Pick the tone (and therefore the default examples) that fits the relationship. It can still be changed per draft.
  function defaultTone(p) {
    const rel = (p.relationship || '').toLowerCase();
    if (/friend/.test(rel) || (/peer|classmate/.test(rel) && p.level >= 4)) return 'casual';
    if (p.student && S.getSettings().student) return 'casual'; // both students
    if (p.prospect) return 'professional'; // a first message to someone you barely know
    if (/professional|senior|mentor|manager|recruiter|professor|dr\b/.test(rel)) return 'professional';
    return 'friendly';
  }

  // ---------- writing examples ----------
  const TONE_LABEL = { friendly: 'Friendly', professional: 'Professional', casual: 'Casual' };
  function currentExamples() {
    return NT.prompts.resolveExamples(S.getSettings(), $('#draft-tone').value, $('#draft-examples-text').value);
  }
  function updateExamplesSource() {
    const { source } = currentExamples();
    const tone = TONE_LABEL[$('#draft-tone').value];
    $('#examples-source').textContent = {
      custom: '· using these (overrides defaults)',
      default: `· using your default ${tone} examples`,
      none: `· no ${tone} defaults yet (add them in Settings)`,
    }[source];
  }
  $('#draft-tone').addEventListener('change', updateExamplesSource);
  $('#draft-examples-text').addEventListener('input', updateExamplesSource);

  function renderHistory(p) {
    $('#history-section').hidden = !p.history.length;
    $('#history-list').replaceChildren(...p.history.slice(-5).reverse().map(x =>
      h('li', {}, h('span', { title: x.date }, shortDate(x.date)), x.type, x.note ? h('span', { class: 'hn' }, x.note) : null)));
  }

  function renderIdeas({ enter = false } = {}) {
    $('#ideas-list').replaceChildren(...ideasState.ideas.map((idea, i) =>
      h('button', {
        class: 'idea' + (i === ideasState.selected ? ' selected' : '') + (enter ? ' enter' : ''),
        style: enter ? '--i: ' + i : null,
        onclick: () => { ideasState.selected = i; $('#ideas-custom').value = ''; renderIdeas(); },
      },
        h('span', { class: 't' }, idea.title),
        h('span', { class: 'meta' }, `${idea.channel.replace('_', ' ')} · ${idea.effort} effort`),
        h('span', { class: 'd' }, idea.description),
        h('span', { class: 'w' }, idea.why))));
    updateOptionsBox();
  }

  // ---------- real options (web search) ----------
  // Offered for ideas that involve going somewhere: in-person / other ideas, or one you typed yourself.
  const canSearch = idea => !!idea && (typeof idea === 'string' || idea.channel === 'in_person' || idea.channel === 'other');
  const ideaKey = idea => (typeof idea === 'string' ? 's:' + idea : 'i:' + idea.title);
  const selectedOption = () => (ideasState.option != null ? ideasState.options[ideasState.option] : null);

  function clearOptions() {
    ideasState.options = []; ideasState.note = ''; ideasState.option = null; ideasState.optionsFor = null;
    $('#options-list').replaceChildren();
    $('#options-status').replaceChildren();
  }

  function updateOptionsBox() {
    const idea = chosenIdea();
    const show = canSearch(idea);
    $('#options-box').hidden = !show;
    // Options found for a different idea don't apply anymore.
    if (ideasState.optionsFor && (!show || ideaKey(idea) !== ideasState.optionsFor)) clearOptions();
  }

  function renderOptions({ enter = false } = {}) {
    const cards = ideasState.options.map((o, i) => {
      const safeUrl = /^https?:\/\//i.test(o.url || '') ? o.url : null;
      return h('div', {
        class: 'option' + (i === ideasState.option ? ' selected' : '') + (enter ? ' enter' : ''),
        style: enter ? '--i: ' + i : null,
        role: 'button', tabindex: '0',
        title: i === ideasState.option ? 'Click again to stop using this' : 'Use this in the draft',
        onclick: e => {
          if (e.target.closest('a')) return;
          ideasState.option = ideasState.option === i ? null : i;
          renderOptions();
        },
        onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } },
      },
        h('span', { class: 't' }, o.name),
        safeUrl ? h('a', { href: safeUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Check it', ico('arrow-up-right', { size: 12 })) : null,
        h('span', { class: 'meta' }, [o.when, o.where, o.price].filter(Boolean).join(' · ') || 'Details not listed'),
        o.why ? h('span', { class: 'w' }, o.why) : null);
    });
    $('#options-list').replaceChildren(...cards, ideasState.note ? h('p', { class: 'options-note' }, ideasState.note) : '');
  }

  $('#btn-find-options').addEventListener('click', async () => {
    const p = byId(ideasState.id);
    const idea = chosenIdea();
    if (!canSearch(idea)) return;
    const btn = $('#btn-find-options'), st = $('#options-status');
    const key = ideaKey(idea);
    setBusy(btn, st, true, 'Searching the web… (10–30 seconds)');
    const box = $('#options-list');
    box.replaceChildren(...skeletonOptions(3));
    box.setAttribute('aria-busy', 'true');
    try {
      const out = await NT.ai.findOptions(p, S.getSettings(), currentMode(), idea, $('#ideas-focus').value.trim());
      setBusy(btn, st, false);
      if (!chosenIdea() || ideaKey(chosenIdea()) !== key) { renderOptions(); return; } // idea changed while searching
      ideasState.options = (out.options || []).filter(o => o && o.name).slice(0, 4);
      ideasState.note = out.note || '';
      ideasState.option = null;
      ideasState.optionsFor = key;
      renderOptions({ enter: true });
      const ran = `${out.searches} search${out.searches === 1 ? '' : 'es'}`;
      const ERR = {
        max_uses_exceeded: 'hit the search limit', too_many_requests: 'search was rate limited',
        unavailable: 'search was unavailable', query_too_long: 'a query was too long',
      };
      const problems = (out.errors || []).map(c => ERR[c] || c).join(', ');
      st.textContent = ideasState.options.length
        ? `Click one to use it in your draft. Check the link before you invite anyone. (${ran})`
        : `Nothing turned up (${ran}${problems ? `; ${problems}` : ''}). Try again, or open the browser console (F12) for details.`;
    } catch (err) {
      renderOptions();
      setBusy(btn, st, false);
      showError(st, err);
    } finally {
      box.removeAttribute('aria-busy');
    }
  });

  $('#btn-copy-options-prompt').addEventListener('click', () => {
    const p = byId(ideasState.id);
    const idea = chosenIdea();
    if (!canSearch(idea)) return;
    copy(NT.prompts.optionsCopyPrompt(p, S.getSettings(), currentMode(), idea, $('#ideas-focus').value.trim()), $('#btn-copy-options-prompt'));
  });

  // Switching Build/Maintain here also updates the person's saved goal.
  $('#ideas-mode').addEventListener('change', () => {
    const p = byId(ideasState.id);
    if (p) { p.mode = currentMode(); persist(); }
    // New goal, fresh start: forget earlier ideas so they're no longer avoided, and clear the old list.
    ideasState.seen = [];
    ideasState.ideas = [];
    ideasState.selected = null;
    renderIdeas();
    $('#ideas-status').replaceChildren();
    $('#btn-gen-ideas').textContent = 'Suggest ideas';
  });
  $('#ideas-custom').addEventListener('input', () => {
    if ($('#ideas-custom').value.trim() && ideasState.selected != null) { ideasState.selected = null; renderIdeas(); }
    else updateOptionsBox();
  });

  $('#btn-gen-ideas').addEventListener('click', async () => {
    const p = byId(ideasState.id);
    const btn = $('#btn-gen-ideas'), st = $('#ideas-status');
    setBusy(btn, st, true, 'Thinking of ideas…');
    const list = $('#ideas-list');
    list.replaceChildren(...skeletonIdeas(5));
    list.setAttribute('aria-busy', 'true');
    try {
      ideasState.ideas = await NT.ai.suggestIdeas(p, S.getSettings(), currentMode(), $('#ideas-focus').value.trim(), ideasState.seen);
      ideasState.seen.push(...ideasState.ideas.map(i => i.title));
      ideasState.seen = ideasState.seen.slice(-40);
      ideasState.selected = null;
      renderIdeas({ enter: true });
      setBusy(btn, st, false);
      btn.textContent = 'New ideas';
      st.textContent = 'Pick one, then draft a message.';
    } catch (err) {
      renderIdeas(); // put back what was there
      setBusy(btn, st, false);
      showError(st, err);
    } finally {
      list.removeAttribute('aria-busy');
    }
  });

  $('#btn-copy-ideas-prompt').addEventListener('click', () => {
    const p = byId(ideasState.id);
    copy(NT.prompts.ideasCopyPrompt(p, S.getSettings(), currentMode(), $('#ideas-focus').value.trim(), ideasState.seen), $('#btn-copy-ideas-prompt'));
  });

  function needIdea(st) {
    const idea = chosenIdea();
    if (!idea) { showError(st, new Error('Pick an idea above or type your own first.')); return null; }
    return idea;
  }

  $('#btn-draft').addEventListener('click', async () => {
    const p = byId(ideasState.id);
    const btn = $('#btn-draft'), st = $('#draft-status');
    const idea = needIdea(st);
    if (!idea) return;
    setBusy(btn, st, true, 'Drafting…');
    const out = $('#draft-out'), wasHidden = out.hidden, skel = skeletonDraft();
    out.before(skel);
    out.hidden = true;
    try {
      const res = await NT.ai.draftMessage(p, S.getSettings(), currentMode(), NT.prompts.ideaWithOption(idea, selectedOption()), $('#draft-tone').value, currentExamples().text);
      $('#draft-subject').value = res.subject || '';
      $('#draft-subject').hidden = !res.subject;
      $('#draft-body').value = res.body || '';
      $('#draft-out').hidden = false;
      setBusy(btn, st, false);
      st.textContent = 'Edit as needed, then copy and send.';
    } catch (err) {
      out.hidden = wasHidden;
      setBusy(btn, st, false);
      showError(st, err);
    } finally {
      skel.remove();
    }
  });

  $('#btn-copy-draft-prompt').addEventListener('click', () => {
    const p = byId(ideasState.id);
    const idea = needIdea($('#draft-status'));
    if (!idea) return;
    $('#draft-status').replaceChildren();
    copy(NT.prompts.draftCopyPrompt(p, S.getSettings(), currentMode(), NT.prompts.ideaWithOption(idea, selectedOption()), $('#draft-tone').value, currentExamples().text), $('#btn-copy-draft-prompt'));
  });

  $('#btn-copy-draft').addEventListener('click', () => {
    const subj = $('#draft-subject').value.trim();
    const body = $('#draft-body').value;
    copy(subj && !$('#draft-subject').hidden ? `Subject: ${subj}\n\n${body}` : body, $('#btn-copy-draft'));
  });

  $('#btn-log-sent').addEventListener('click', () => {
    const idea = chosenIdea();
    const type = idea ? (typeof idea === 'string' ? idea : idea.title) : 'Sent message';
    openLog(ideasState.id, { type: type.slice(0, 100), onDone: () => dlgIdeas.close() });
  });

  // ---------- settings ----------
  const dlgSettings = $('#dlg-settings');
  const fs = $('#form-settings');
  $('#btn-settings').addEventListener('click', () => {
    const s = S.getSettings();
    // Older settings had one "Role / school" string; show it as the first work row until saved.
    const myJobs = Array.isArray(s.jobs) && s.jobs.length ? s.jobs : s.role ? [{ title: s.role, company: '' }] : [];
    fillRepeat(REPEAT.myJobs, myJobs.filter(j => j && typeof j === 'object'));
    for (const k of ['name', 'location', 'interests', 'goal', 'bio', 'university', 'major', 'resume', 'exFriendly', 'exProfessional', 'exCasual', 'apiKey', 'model']) {
      fs.elements[k].value = s[k] || '';
    }
    fs.elements.student.checked = !!s.student;
    fillRepeat(REPEAT.myOrgs, Array.isArray(s.orgs) ? s.orgs : []);
    updateMyStudentFields();
    updateResumeStatus();
    dlgSettings.showModal();
  });

  // ---------- resume upload ----------
  // pdf.js is loaded from the CDN only when a PDF is picked; the text is extracted here in the browser.
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  const RESUME_MAX = 6000; // matches the cap used in prompts (about 1,500 tokens)
  let pdfjsPromise = null;
  const loadScript = src => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load the PDF reader. Check your internet connection.'));
    document.head.append(s);
  });
  function loadPdfJs() {
    // A web worker can't start from a file:// page, so the worker script is loaded on the page too and
    // pdf.js runs it on the main thread. That's fine for a resume-sized PDF.
    if (!pdfjsPromise) {
      pdfjsPromise = Promise.all([loadScript(PDFJS + 'pdf.min.js'), loadScript(PDFJS + 'pdf.worker.min.js')])
        .then(() => {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
          return window.pdfjsLib;
        })
        .catch(err => { pdfjsPromise = null; throw err; });
    }
    return pdfjsPromise;
  }

  // Warm the browser cache when the pointer or focus reaches a PDF action, so reading starts sooner.
  let pdfPrefetched = false;
  function prefetchPdfJs() {
    if (pdfPrefetched || pdfjsPromise) return;
    pdfPrefetched = true;
    for (const f of ['pdf.min.js', 'pdf.worker.min.js']) document.head.append(h('link', { rel: 'prefetch', href: PDFJS + f, as: 'script' }));
  }
  for (const id of ['#btn-autofill', '#btn-resume-upload']) {
    $(id).addEventListener('pointerenter', prefetchPdfJs, { once: true });
    $(id).addEventListener('focus', prefetchPdfJs, { once: true });
  }

  async function pdfText(file) {
    const pdfjs = await loadPdfJs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let i = 1; i <= Math.min(doc.numPages, 5); i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push(content.items.map(it => it.str + (it.hasEOL ? '\n' : '')).join(''));
    }
    return pages.join('\n');
  }

  const tidyResume = t => t.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  function updateResumeStatus(msg) {
    const text = fs.elements.resume.value.trim();
    const words = text ? text.split(/\s+/).length : 0;
    let status = msg || (words ? `${words} words` : 'No resume added');
    if (text.length > RESUME_MAX) status += ` · only the first ${RESUME_MAX.toLocaleString()} characters are sent to the AI`;
    $('#resume-status').textContent = status;
  }

  $('#btn-resume-upload').addEventListener('click', () => $('#resume-file').click());
  $('#btn-resume-clear').addEventListener('click', () => { fs.elements.resume.value = ''; updateResumeStatus(); });
  fs.elements.resume.addEventListener('input', () => updateResumeStatus());
  $('#resume-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    updateResumeStatus(`Reading ${file.name}…`);
    try {
      const text = tidyResume(isPdf ? await pdfText(file) : await file.text());
      if (!text) {
        updateResumeStatus("Couldn't find any text in that file. If it's a scanned image, paste the text instead.");
        return;
      }
      fs.elements.resume.value = text;
      updateResumeStatus(`Read ${file.name} · ${text.split(/\s+/).length} words. Check it, then Save.`);
    } catch (err) {
      updateResumeStatus(`Couldn't read that file: ${err.message || err}`);
    }
  });
  function updateMyStudentFields() { $('#my-student-fields').hidden = !fs.elements.student.checked; }
  fs.elements.student.addEventListener('change', updateMyStudentFields);

  fs.addEventListener('submit', e => {
    e.preventDefault();
    const raw = Object.fromEntries(new FormData(fs).entries());
    for (const k in raw) raw[k] = raw[k].trim();
    // Like a contact's: kept when unchecked (so re-checking restores them) but only used while checked.
    raw.student = fs.elements.student.checked;
    raw.orgs = readRepeat(REPEAT.myOrgs).filter(o => o.name).slice(0, 3);
    raw.jobs = readRepeat(REPEAT.myJobs).slice(0, 3);
    raw.role = ''; // replaced by the work rows above
    S.saveSettings(raw);
    if (dlgIdeas.open) { updateExamplesSource(); updateCopyPrompts(); }
    dlgSettings.close();
    rankMsg = null;
    render(); // the goal may have changed
    toast('Settings saved');
  });

  // ---------- export / import ----------
  function exportJSON() {
    const blob = new Blob([S.exportJSON(people)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `network-${S.todayISO()}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Exported ${people.length} people`);
  }

  const dlgImport = $('#dlg-import');
  let pendingImport = null;
  const importJSON = () => $('#import-file').click();
  menuButton($('#btn-more'), [
    { icon: 'upload', label: 'Import…', hint: 'Merge or replace from a JSON file', onSelect: importJSON },
    { icon: 'download', label: 'Export', hint: 'Download everyone as JSON', onSelect: exportJSON },
  ], { align: 'right' });
  $('#import-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      pendingImport = S.parseImport(await file.text());
    } catch (err) {
      toast('Import failed: ' + err.message);
      return;
    }
    const n = pendingImport.people.length;
    const existing = new Set(people.map(p => p.id));
    const updates = pendingImport.people.filter(p => existing.has(p.id)).length;
    $('#import-summary').textContent =
      `${n} people found in ${file.name} (${n - updates} new, ${updates} matching existing)` +
      (pendingImport.skipped ? `; ${pendingImport.skipped} skipped for missing a first name.` : '.');
    dlgImport.showModal();
  });

  function finishImport(replace) {
    if (!pendingImport) return;
    const incoming = pendingImport.people;
    const before = { people, settings: S.getSettings() };
    if (replace) people = incoming;
    else {
      const map = new Map(people.map(p => [p.id, p]));
      for (const p of incoming) map.set(p.id, p);
      people = [...map.values()];
    }
    // Restore "About you" if this browser doesn't have it yet.
    const s = S.getSettings();
    if (pendingImport.me && !s.name) S.saveSettings({ ...s, ...pendingImport.me, apiKey: s.apiKey, model: s.model });
    dlgImport.close();
    persistAnimated();
    toast(replace ? `Replaced everyone with ${incoming.length} imported people` : `Imported ${incoming.length} people`, {
      label: 'Undo',
      ms: 10000,
      fn: () => { people = before.people; S.saveSettings(before.settings); persistAnimated(); },
    });
    pendingImport = null;
  }
  $('#btn-import-merge').addEventListener('click', () => finishImport(false));
  $('#btn-import-replace').addEventListener('click', () => finishImport(true));

  // ---------- wiring ----------
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(closeOnClickOutside);
  document.querySelectorAll('dialog').forEach(d => {
    new MutationObserver(syncScrollLock).observe(d, { attributes: true, attributeFilter: ['open'] });
    rubberBand(d.classList.contains('cmd') ? d.querySelector('.cmd-list') : d); // the command menu scrolls its list, not itself
  });
  $('#btn-add').addEventListener('click', () => openPerson(null, { prospect: view.tab === 'potential' }));
  $('#search').addEventListener('input', e => { view.query = e.target.value; render(); });
  $('#filter').addEventListener('change', e => { view.filter = e.target.value; render(); });
  $('#sort').addEventListener('change', e => { view.sort = e.target.value; render(); });
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !e.target.closest('input, textarea, select, dialog')) { e.preventDefault(); $('#search').focus(); }
    if (e.key === 'n' && !e.target.closest('input, textarea, select, dialog')) { e.preventDefault(); openPerson(null, { prospect: view.tab === 'potential' }); }
  });
  // ---------- action menus (Autofill, Import/Export) ----------
  // A button that opens a short list of actions. Focus stays on the button; arrows move, Enter picks, Esc closes.
  // The menu drops down from the button (it grows from 90% at the button's edge) and folds back up when it closes.
  // `hover`: it also opens when the mouse rests on the button, and closes once the mouse has left both.
  function menuButton(btn, items, { align = 'left', hover = false } = {}) {
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    const menu = h('ul', { class: 'combo-menu action-menu from-' + align, role: 'menu', hidden: true });
    let els = [], active = -1, isOpen = false, byHover = false, closing, hoverTimer;
    const highlight = () => els.forEach((li, i) => li.classList.toggle('active', i === active));
    function place() {
      const r = btn.getBoundingClientRect();
      const left = align === 'right' ? r.right - menu.offsetWidth : r.left;
      menu.style.left = Math.max(8, Math.min(left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top = (r.bottom + 4) + 'px';
    }
    function open(first = -1) {
      clearTimeout(closing);
      menu.classList.remove('closing'); // reopening mid-close just reverses the fold
      isOpen = true;
      if (!menu.isConnected) (btn.closest('dialog') || document.body).append(menu);
      els = items.map((it, i) => h('li', {
        role: 'menuitem',
        onmousedown: e => { e.preventDefault(); choose(i); },
        onmousemove: () => { if (active !== i) { active = i; highlight(); } },
      }, it.icon ? ico(it.icon) : null, h('span', { class: 'mi' }, h('span', {}, it.label), it.hint ? h('small', {}, it.hint) : null)));
      menu.replaceChildren(...els);
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      active = first;
      highlight();
      place();
    }
    function close() {
      clearTimeout(hoverTimer);
      if (!isOpen) return;
      isOpen = false;
      byHover = false;
      btn.setAttribute('aria-expanded', 'false');
      if (!motionOK()) { menu.hidden = true; return; }
      menu.classList.add('closing');
      closing = setTimeout(() => { menu.hidden = true; menu.classList.remove('closing'); }, 120);
    }
    function choose(i) { close(); items[i].onSelect(); }
    btn.addEventListener('mousedown', e => {
      if (btn.disabled) return;
      e.preventDefault();
      btn.focus();
      if (isOpen && byHover) { byHover = false; return; } // already opened by hovering: the click keeps it open
      isOpen ? close() : open();
    });
    btn.addEventListener('click', e => { if (e.detail === 0) (isOpen ? close() : open(0)); }); // keyboard Enter/Space
    btn.addEventListener('blur', () => { if (!byHover) close(); });
    if (hover) {
      const stay = () => clearTimeout(hoverTimer);
      const leave = e => { if (e.pointerType !== 'mouse' || !byHover) return; clearTimeout(hoverTimer); hoverTimer = setTimeout(close, 220); };
      btn.addEventListener('pointerenter', e => {
        if (e.pointerType !== 'mouse' || btn.disabled) return;
        stay();
        if (!isOpen) hoverTimer = setTimeout(() => { open(); byHover = true; }, 120); // a short pause, so passing over doesn't open it
      });
      btn.addEventListener('pointerleave', leave);
      menu.addEventListener('pointerenter', stay);
      menu.addEventListener('pointerleave', leave);
    }
    btn.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen) { open(0); return; }
        const n = els.length;
        active = e.key === 'ArrowDown' ? (active + 1) % n : (active - 1 + n) % n;
        highlight();
      } else if ((e.key === 'Enter' || e.key === ' ') && isOpen && active >= 0) {
        e.preventDefault();
        choose(active);
      } else if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab') close();
    });
    document.addEventListener('scroll', e => { if (isOpen && e.target !== menu) close(); }, true);
    window.addEventListener('resize', close);
  }

  // ---------- pick-or-type dropdowns ----------
  // Replaces a native <datalist> (unstyled, misaligned, and it hides every option that doesn't match the text)
  // with a themed menu the width of the box. It always lists every option: typing moves matches to the top.
  function combobox(input) {
    const list = document.getElementById(input.getAttribute('list'));
    if (!list) return;
    const options = [...list.options].map(o => o.value).filter(Boolean);
    input.removeAttribute('list');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'false');

    const wrap = h('span', { class: 'combo' });
    input.replaceWith(wrap);
    const toggle = h('button', { type: 'button', class: 'combo-toggle', tabindex: '-1', 'aria-label': 'Show options' }, ico('chevron-down'));
    wrap.append(input, toggle);
    const menu = h('ul', { class: 'combo-menu', role: 'listbox', hidden: true });
    let items = [], active = -1, picking = false;

    function place() {
      const r = input.getBoundingClientRect();
      menu.style.left = r.left + 'px';
      menu.style.width = r.width + 'px';
      const below = window.innerHeight - r.bottom - 8;
      const height = Math.min(menu.scrollHeight, 240);
      if (below < height && r.top > below) { menu.style.top = ''; menu.style.bottom = (window.innerHeight - r.top + 4) + 'px'; }
      else { menu.style.bottom = ''; menu.style.top = (r.bottom + 4) + 'px'; }
    }

    function build(filtering) {
      const q = filtering ? input.value.trim().toLowerCase() : '';
      const cur = input.value.trim().toLowerCase();
      const hits = q ? options.filter(o => o.toLowerCase().includes(q)) : [];
      const ordered = q ? [...hits, ...options.filter(o => !hits.includes(o))] : options;
      items = ordered.map(o => h('li', {
        role: 'option',
        class: [o.toLowerCase() === cur ? 'current' : '', q && !hits.includes(o) ? 'dim' : ''].filter(Boolean).join(' ') || null,
        onmousedown: e => { e.preventDefault(); pick(o); },
      }, h('span', {}, o), o.toLowerCase() === cur ? ico('check', { size: 14, cls: 'tick' }) : null));
      menu.replaceChildren(...items);
      active = q && hits.length ? 0 : ordered.findIndex(o => o.toLowerCase() === cur);
      highlight();
    }

    function highlight() {
      items.forEach((li, i) => li.classList.toggle('active', i === active));
      if (items[active]) items[active].scrollIntoView({ block: 'nearest' });
    }

    function open(filtering = false) {
      if (!menu.isConnected) (input.closest('dialog') || document.body).append(menu);
      menu.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      build(filtering);
      place();
    }
    function close() { menu.hidden = true; input.setAttribute('aria-expanded', 'false'); }
    function pick(value) {
      input.value = value;
      picking = true; // other listeners see the change, but the menu doesn't reopen
      input.dispatchEvent(new Event('input', { bubbles: true }));
      picking = false;
      close();
      input.focus();
    }

    input.addEventListener('click', () => (menu.hidden ? open() : null));
    input.addEventListener('input', () => { if (!picking) open(true); });
    input.addEventListener('blur', close);
    toggle.addEventListener('mousedown', e => { e.preventDefault(); input.focus(); menu.hidden ? open() : close(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (menu.hidden) { open(); return; }
        const n = items.length;
        active = e.key === 'ArrowDown' ? (active + 1) % n : (active - 1 + n) % n;
        highlight();
      } else if (e.key === 'Enter' && !menu.hidden && items[active]) {
        e.preventDefault();
        pick(items[active].textContent);
      } else if (e.key === 'Escape' && !menu.hidden) {
        e.preventDefault(); // close the menu, not the dialog
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab') close();
    });
    // The menu is fixed-position, so close it if the page or dialog scrolls underneath it.
    document.addEventListener('scroll', e => { if (!menu.hidden && e.target !== menu) close(); }, true);
    window.addEventListener('resize', close);
  }
  document.querySelectorAll('input[list]').forEach(combobox);

  // Same themed menu for a fixed list (a <select>). The real select stays in the form, hidden, so FormData,
  // change listeners and code that sets .value keep working; a button shows the choice and opens the menu.
  // `fit`: size the button to its longest option (like a native select) instead of filling its container.
  function themedSelect(select, { fit = false } = {}) {
    const btn = h('button', {
      type: 'button', class: 'select-btn' + (fit ? ' fit' : ''),
      'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': select.getAttribute('aria-label'),
    });
    const text = h('span', { class: 'label' });
    btn.append(text, ico('chevron-down', { cls: 'chev' }));
    select.before(btn);
    select.hidden = true;
    const menu = h('ul', { class: 'combo-menu', role: 'listbox', hidden: true });
    let items = [], active = -1;

    const label = () => { text.textContent = select.selectedOptions[0]?.textContent || ''; };
    // Keep the button in sync when code sets select.value directly (e.g. when a person is opened for editing).
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(select, 'value', {
      get() { return desc.get.call(this); },
      set(v) { desc.set.call(this, v); label(); },
    });
    if (fit) {
      // Measure each option so the button doesn't change width when the choice changes.
      let widest = 0;
      for (const o of select.options) { text.textContent = o.textContent; widest = Math.max(widest, btn.offsetWidth); }
      if (widest) btn.style.minWidth = Math.ceil(widest) + 'px';
    }
    label();

    function place() {
      const r = btn.getBoundingClientRect();
      menu.style.minWidth = r.width + 'px'; // at least as wide as the box; wider if an option needs it
      menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
      const below = window.innerHeight - r.bottom - 8;
      const height = Math.min(menu.scrollHeight, 240);
      if (below < height && r.top > below) { menu.style.top = ''; menu.style.bottom = (window.innerHeight - r.top + 4) + 'px'; }
      else { menu.style.bottom = ''; menu.style.top = (r.bottom + 4) + 'px'; }
    }
    function highlight() {
      items.forEach((li, i) => li.classList.toggle('active', i === active));
      if (items[active]) items[active].scrollIntoView({ block: 'nearest' });
    }
    function open() {
      if (!menu.isConnected) (btn.closest('dialog') || document.body).append(menu);
      // Options marked hidden (e.g. sorts that don't apply to the current tab) are left out of the menu.
      const opts = [...select.options].map((o, i) => ({ o, i })).filter(x => !x.o.hidden);
      items = opts.map(({ o, i }) => h('li', {
        role: 'option',
        class: o.selected ? 'current' : null,
        'data-index': i,
        onmousedown: e => { e.preventDefault(); pick(i); },
      }, h('span', {}, o.textContent), o.selected ? ico('check', { size: 14, cls: 'tick' }) : null));
      menu.replaceChildren(...items);
      active = opts.findIndex(x => x.o.selected);
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      highlight();
      place();
    }
    function close() { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
    function pick(i) {
      const changed = select.selectedIndex !== i;
      select.selectedIndex = i;
      label();
      close();
      btn.focus();
      if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    btn.addEventListener('mousedown', e => { e.preventDefault(); btn.focus(); menu.hidden ? open() : close(); });
    btn.addEventListener('click', e => { if (e.detail === 0 && menu.hidden) open(); }); // keyboard "click" (Enter/Space)
    btn.addEventListener('blur', close);
    btn.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (menu.hidden) { open(); return; }
        const n = items.length;
        active = e.key === 'ArrowDown' ? (active + 1) % n : (active - 1 + n) % n;
        highlight();
      } else if ((e.key === 'Enter' || e.key === ' ') && !menu.hidden) {
        e.preventDefault();
        if (items[active]) pick(Number(items[active].dataset.index));
      } else if (e.key === 'Escape' && !menu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab') close();
    });
    document.addEventListener('scroll', e => { if (!menu.hidden && e.target !== menu) close(); }, true);
    window.addEventListener('resize', close);
    return btn;
  }
  themedSelect(fp.frequencyPreset);
  themedSelect(fs.elements.model);
  $('#draft-examples summary').append(ico('chevron-down', { cls: 'chev' }));
  const filterBtn = themedSelect($('#filter'), { fit: true });
  themedSelect($('#sort'), { fit: true });
  // The ideas dialog is closed now, so fit can't measure the options; CSS gives this one its fixed width instead.
  themedSelect($('#draft-tone'), { fit: true }).classList.add('tone-btn');

  // ---------- Network / Potential tabs ----------
  // Each tab keeps its own sort; sorts that don't apply to a tab (Next touchpoint, Level vs. Contact date) are hidden.
  const tabSort = { network: 'due', potential: 'met' };
  function setTab(tab) {
    if (tab === view.tab) return;
    tabSort[view.tab] = view.sort;
    view.tab = tab;
    const sortSel = $('#sort');
    for (const o of sortSel.options) o.hidden = !!o.dataset.tab && o.dataset.tab !== tab;
    view.sort = tabSort[tab];
    sortSel.value = view.sort;
    render();
  }
  document.querySelectorAll('.tabs .tab').forEach(t => t.addEventListener('click', () => setTab(t.dataset.tab)));
  for (const o of $('#sort').options) o.hidden = !!o.dataset.tab && o.dataset.tab !== view.tab;

  // ---------- command menu (Ctrl+K / ⌘K) ----------
  // One place to find anyone and run any action from the keyboard. With nothing typed it shows the common actions
  // and who's overdue; typing filters people first (name, role, company, city, tags), then actions.
  const dlgCmd = $('#dlg-cmd'), cmdInput = $('#cmd-input'), cmdList = $('#cmd-list');
  const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
  let cmdItems = [], cmdActive = 0;
  const kbd = (...keys) => h('span', { class: 'keys' }, keys.map(k => h('kbd', {}, k)));
  $('#cmd-foot').append(
    h('span', {}, kbd('↑', '↓'), ' move'), h('span', {}, kbd('↵'), ' open'),
    h('span', { class: 'person-hint' }, kbd(MOD, '↵'), ' ideas & drafts'), h('span', { class: 'person-hint log-hint' }, kbd('Alt', '↵'), ' log touchpoint'));

  const cmdActions = () => [
    { icon: 'plus', label: 'Add person', words: 'new create contact', keys: ['N'], common: true, run: () => openPerson() },
    { icon: 'plus', label: 'Add potential connection', words: 'new create prospect', common: true, run: () => { setTab('potential'); openPerson(null, { prospect: true }); } },
    { icon: 'arrow-right', label: 'Go to Network', words: 'tab list', run: () => setTab('network') },
    { icon: 'arrow-right', label: 'Go to Potential connections', words: 'tab list prospects', run: () => setTab('potential') },
    { icon: 'search', label: 'Search the list', words: 'filter find', keys: ['/'], run: () => $('#search').focus() },
    { icon: 'settings', label: 'Settings', words: 'api key preferences resume goal examples', common: true, run: () => $('#btn-settings').click() },
    { icon: 'upload', label: 'Import…', words: 'json restore merge replace', common: true, run: () => importJSON() },
    { icon: 'download', label: 'Export', words: 'json backup download', common: true, run: () => exportJSON() },
  ];

  function cmdRender() {
    const q = fold(cmdInput.value.trim());
    const words = q.split(' ').filter(Boolean);
    const hit = text => words.every(w => text.includes(w));
    // Nothing typed: only the five most-used actions, so the list stays short; the rest appear when you type.
    const acts = cmdActions().filter(a => (q ? hit(fold(a.label + ' ' + a.words)) : a.common));
    const due = p => (p.prospect ? (contactByDays(p) ?? 9999) : S.dueInfo(p).days);
    const ppl = q
      ? people.map(p => ({ p, name: fold(fullName(p)) }))
          .filter(x => hit(fold([fullName(x.p), ...x.p.jobs.flatMap(j => [j.title, j.company]), x.p.location, x.p.metAt, ...x.p.tags].join(' '))))
          .sort((a, b) => (b.name.startsWith(q) - a.name.startsWith(q)) || a.name.localeCompare(b.name))
          .slice(0, 8).map(x => x.p)
      : people.filter(isOverdue).sort((a, b) => due(a) - due(b)).slice(0, 5);
    const personItem = p => {
      const late = isOverdue(p);
      const when = p.prospect ? (p.contactBy ? (late ? 'Contact by ' + shortDate(p.contactBy) + ' (missed)' : 'Contact by ' + shortDate(p.contactBy)) : 'Potential connection') : S.dueInfo(p).label;
      return {
        icon: 'user', label: fullName(p), sub: subtitle(p) === '—' ? '' : subtitle(p), when, late, person: p,
        run: () => openPerson(p.id), alt: p.prospect ? null : () => openLog(p.id), mod: () => openIdeas(p.id),
      };
    };
    const groups = q
      ? [['People', ppl.map(personItem)], ['Actions', acts]]
      : [['Overdue', ppl.map(personItem)], ['Actions', acts]];
    cmdItems = [];
    const els = [];
    for (const [title, items] of groups) {
      if (!items.length) continue;
      els.push(h('li', { class: 'cmd-group', role: 'presentation' }, title));
      for (const it of items) {
        const i = cmdItems.push(it) - 1;
        els.push(h('li', {
          id: 'cmd-' + i, class: 'cmd-item', role: 'option',
          onmousemove: () => { if (cmdActive !== i) { cmdActive = i; cmdHighlight(); } },
          onmousedown: e => { e.preventDefault(); cmdRun(i, e); },
        }, ico(it.icon), h('span', { class: 'cmd-label' }, it.label),
          h('span', { class: 'cmd-sub' }, it.sub || ''),
          it.when ? h('span', { class: 'cmd-when' + (it.late ? ' late' : '') }, it.when) : null,
          it.keys ? kbd(...it.keys) : null));
      }
    }
    if (!cmdItems.length) els.push(h('li', { class: 'cmd-empty', role: 'presentation' }, 'No matches. Try a name, company, city or tag.'));
    cmdList.replaceChildren(...els);
    cmdActive = 0;
    cmdHighlight();
  }
  function cmdHighlight() {
    cmdList.querySelectorAll('.cmd-item').forEach((li, i) => {
      const on = i === cmdActive;
      li.classList.toggle('active', on);
      li.setAttribute('aria-selected', on);
      if (on) li.scrollIntoView({ block: 'nearest' });
    });
    const it = cmdItems[cmdActive];
    if (it) cmdInput.setAttribute('aria-activedescendant', 'cmd-' + cmdActive); else cmdInput.removeAttribute('aria-activedescendant');
    dlgCmd.classList.toggle('on-person', !!it?.person);
    dlgCmd.classList.toggle('on-prospect', !!it?.person?.prospect); // no touchpoint log for potential connections
  }
  function cmdRun(i, e = {}) {
    const it = cmdItems[i];
    if (!it) return;
    dlgCmd.close();
    if ((e.ctrlKey || e.metaKey) && it.mod) it.mod();
    else if (e.altKey && it.alt) it.alt();
    else it.run();
  }
  function openCmd() {
    cmdInput.value = '';
    cmdRender();
    dlgCmd.showModal();
    cmdInput.focus();
  }
  cmdInput.addEventListener('input', cmdRender);
  cmdInput.addEventListener('keydown', e => {
    const n = cmdItems.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) { cmdActive = (cmdActive + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; cmdHighlight(); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      cmdRun(cmdActive, e);
    }
  });
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'k') return;
    if (dlgCmd.open) { e.preventDefault(); dlgCmd.close(); return; }
    if (document.querySelector('dialog[open]')) return; // not on top of a form you're filling in
    e.preventDefault();
    openCmd();
  });

  // ---------- themed calendar for date fields ----------
  // The real <input type="date"> stays (typing a date still works, and it's what gets saved); this popup only fills
  // it in. Dates stay "YYYY-MM-DD" strings and all math uses local year/month/day. Never `new Date("YYYY-MM-DD")`,
  // which is UTC and would shift dates a day early in US time zones. Day steps use the Date constructor, not
  // milliseconds, so daylight-saving changes can't skip or repeat a day.
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const pad2 = n => String(n).padStart(2, '0');
  const isoOf = (y, m, d) => { const dt = new Date(y, m, d); return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`; };
  const partsOf = iso => { const [y, m, d] = iso.split('-').map(Number); return { y, m: m - 1, d }; };
  const validISO = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

  function themedDate(input) {
    const wrap = h('span', { class: 'combo date-wrap' });
    input.replaceWith(wrap);
    const toggle = h('button', { type: 'button', class: 'date-toggle', 'aria-label': 'Open calendar', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, ico('calendar'));
    wrap.append(input, toggle);
    const cal = h('div', { class: 'cal', role: 'dialog', 'aria-label': 'Choose a date', hidden: true });
    cal.addEventListener('mousedown', e => e.preventDefault()); // keep focus on the toggle so blur means "clicked away"
    let view = { y: 0, m: 0 }, cursor = '';
    let keyNav = false; // the grey cursor square only shows while moving through days with the keyboard

    const inRange = iso => (!validISO(input.min) || iso >= input.min) && (!validISO(input.max) || iso <= input.max);

    function choose(iso) {
      if (iso && !inRange(iso)) return;
      input.value = iso;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      close();
      toggle.focus();
    }

    function draw() {
      const today = S.todayISO();
      const first = new Date(view.y, view.m, 1).getDay(); // weekday of the 1st, 0 = Sunday
      const cells = [];
      for (let i = 0; i < 42; i++) {
        const iso = isoOf(view.y, view.m, 1 - first + i);
        const p = partsOf(iso);
        const cls = ['day', p.m !== view.m ? 'out' : '', iso === today ? 'today' : '', iso === input.value ? 'sel' : '', keyNav && iso === cursor ? 'cursor' : '']
          .filter(Boolean).join(' ');
        const ok = inRange(iso);
        cells.push(h('button', { type: 'button', tabindex: '-1', class: cls, disabled: !ok, 'aria-label': iso, onclick: () => choose(iso) }, p.d));
      }
      const todayOk = inRange(today);
      cal.replaceChildren(
        h('div', { class: 'cal-head' },
          h('button', { type: 'button', tabindex: '-1', class: 'cal-nav', 'aria-label': 'Previous month', onclick: () => { keyNav = false; shiftMonth(-1); } }, ico('chevron-left')),
          h('span', { class: 'cal-title' }, `${MONTHS[view.m]} ${view.y}`),
          h('button', { type: 'button', tabindex: '-1', class: 'cal-nav', 'aria-label': 'Next month', onclick: () => { keyNav = false; shiftMonth(1); } }, ico('chevron-right'))),
        h('div', { class: 'cal-grid' },
          ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => h('span', { class: 'dow' }, d)),
          cells),
        h('div', { class: 'cal-foot' },
          input.required ? h('span') : h('button', { type: 'button', tabindex: '-1', class: 'ghost', onclick: () => choose('') }, 'Clear'),
          h('button', { type: 'button', tabindex: '-1', class: 'ghost', disabled: !todayOk, onclick: () => choose(today) }, 'Today')));
    }

    function shiftMonth(n) {
      const dt = new Date(view.y, view.m + n, 1);
      view = { y: dt.getFullYear(), m: dt.getMonth() };
      // keep the keyboard cursor in the shown month, on the same day number where possible
      const c = partsOf(cursor);
      const last = new Date(view.y, view.m + 1, 0).getDate();
      cursor = isoOf(view.y, view.m, Math.min(c.d, last));
      draw();
    }

    function moveCursor(days) {
      const c = partsOf(cursor);
      cursor = isoOf(c.y, c.m, c.d + days);
      const p = partsOf(cursor);
      view = { y: p.y, m: p.m };
      draw();
    }

    function place() {
      const r = input.getBoundingClientRect();
      const w = cal.offsetWidth;
      cal.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px'; // keep it on screen
      const below = window.innerHeight - r.bottom - 8;
      if (below < cal.offsetHeight && r.top > below) { cal.style.top = ''; cal.style.bottom = (window.innerHeight - r.top + 4) + 'px'; }
      else { cal.style.bottom = ''; cal.style.top = (r.bottom + 4) + 'px'; }
    }

    function open() {
      if (!cal.isConnected) (input.closest('dialog') || document.body).append(cal);
      cursor = validISO(input.value) ? input.value : (inRange(S.todayISO()) ? S.todayISO() : (input.max || input.min || S.todayISO()));
      const p = partsOf(cursor);
      view = { y: p.y, m: p.m };
      keyNav = false;
      draw();
      cal.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      place();
    }
    function close() { cal.hidden = true; toggle.setAttribute('aria-expanded', 'false'); }

    toggle.addEventListener('mousedown', e => { e.preventDefault(); toggle.focus(); cal.hidden ? open() : close(); });
    toggle.addEventListener('click', e => { if (e.detail === 0 && cal.hidden) open(); }); // Enter/Space on the toggle
    toggle.addEventListener('blur', close);
    toggle.addEventListener('keydown', e => {
      if (cal.hidden) {
        if (e.key === 'ArrowDown') { e.preventDefault(); open(); }
        return;
      }
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (step) { e.preventDefault(); keyNav = true; moveCursor(step); }
      else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); keyNav = true; shiftMonth(e.key === 'PageUp' ? -1 : 1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(cursor); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    // Alt+↓ in the field itself opens the calendar too (the browser's own picker is hidden).
    input.addEventListener('keydown', e => { if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); toggle.focus(); open(); } });
    document.addEventListener('scroll', e => { if (!cal.hidden && !cal.contains(e.target)) close(); }, true);
    window.addEventListener('resize', close);
  }
  document.querySelectorAll('input[type="date"]').forEach(themedDate);

  // Re-render at midnight-ish so "due" labels stay current if the tab stays open.
  setInterval(render, 60 * 60 * 1000);

  render();
})();
