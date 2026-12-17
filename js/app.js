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
  // 1. CSS overscroll-behavior: contain on the popup's scroller (no scroll chaining); at an edge it just stops.
  // 2. While any popup is open, the page behind is locked (html overflow: hidden; scrollbar-gutter: stable keeps
  //    the layout from shifting). On iOS Safari, overflow: hidden alone doesn't stop touch scrolling, so a
  //    touchmove guard blocks any drag that isn't inside something in the popup that can scroll. The lock is
  //    counted from the open dialogs, so stacked popups only unlock when the last one closes, and the page is put
  //    back exactly where it was.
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
    if (view.filter === 'overdue') list = list.filter(isOverdue);
    else if (view.filter === 'soon') list = list.filter(p => S.dueInfo(p).days <= 7);
    else if (view.filter === 'build' || view.filter === 'maintain') list = list.filter(p => p.mode === view.filter);
    const score = p => goalView.scores.get(p.id)?.score ?? -1; // unranked people go last
    // Potential connections: most recently met first; people you haven't met yet after, newest added first.
    const byMet = (a, b) => (b.metDate || '').localeCompare(a.metDate || '') || (b.createdAt || '').localeCompare(a.createdAt || '');
    const tiebreak = view.tab === 'potential' ? byMet : (a, b) => S.dueInfo(a).days - S.dueInfo(b).days;
    const cmp = {
      goal: (a, b) => score(b) - score(a) || tiebreak(a, b),
      due: (a, b) => S.dueInfo(a).days - S.dueInfo(b).days,
      met: byMet,
      // soonest Contact by or follow-up date first; people without one after, most recently met first
      contactBy: (a, b) => (S.dueInfo(a).dueDate || '9999').localeCompare(S.dueInfo(b).dueDate || '9999') || byMet(a, b),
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

  // Overdue = past the due date store.js works out: next touchpoint, Contact by, or follow-up after an outreach.
  const isOverdue = p => S.dueInfo(p).days < 0;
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
    potential: [['Met'], ['Person'], ['Where you met', 'col-opt'], ['Your ask'], ['Status'], ['Tags', 'col-opt'], ['']],
  };

  // "Emailed Dec 16", from a potential connection's latest outreach ('' if there isn't one).
  const OUTREACH_VERB = { Email: 'Emailed', 'LinkedIn message': 'Messaged', Text: 'Texted', Call: 'Called', 'In person': 'Spoke' };
  function outreachLabel(p) {
    const { last } = S.outreachOf(p);
    return last ? `${OUTREACH_VERB[last.type] || 'Reached out'} ${shortDate(last.date)}` : '';
  }
  // "Contact by Dec 20" or "Follow up Dec 23" ('' if no date is set).
  function dueLabel(p) {
    const { dueDate } = S.dueInfo(p);
    return dueDate ? `${S.outreachOf(p).count ? 'Follow up' : 'Contact by'} ${shortDate(dueDate)}` : '';
  }

  // Where a potential connection stands, with the next date under it: red once it has passed, amber within a week.
  function statusCell(p) {
    const { count, last } = S.outreachOf(p);
    const d = S.dueInfo(p), due = dueLabel(p);
    const state = last ? outreachLabel(p) + (count > 1 ? ` · ${count} attempts` : '') : 'Not contacted';
    const title = [last ? `${last.type}, ${last.date}${count > 1 ? ` (${count} attempts)` : ''}` : state, due && `${due} (${d.label.toLowerCase()})`];
    return h('div', { class: 'status', title: title.filter(Boolean).join('\n') },
      h('span', { class: 'state' + (last ? ' reached' : '') }, state),
      due ? h('span', { class: `by ${d.status === 'today' ? 'soon' : d.status}` }, due) : null);
  }

  function prospectRow(p) {
    return h('div', { class: 'row prospect', 'data-id': p.id, style: vtName(p) },
      p.metDate
        ? h('span', { class: 'due met', title: `Date met: ${p.metDate}` }, shortDate(p.metDate))
        : h('span', { class: 'due notmet', title: "You haven't met yet" }, 'Not met'),
      whoCell(p),
      h('span', { class: 'loc col-opt', title: p.metAt }, p.metAt || '—'),
      h('span', { class: 'ask', title: p.ask }, p.ask || '—'),
      statusCell(p),
      tagsCell(p),
      h('div', { class: 'actions' },
        h('button', { class: 'ghost', title: 'Log outreach', 'aria-label': 'Log outreach', onclick: () => openLog(p.id) }, ico('check')),
        h('button', { class: 'ghost promote', title: 'Had the meeting? Move them to your Network', 'aria-label': 'Move to your network', onclick: () => openPromote(p.id) }, ico('arrow-right')),
        h('button', { class: 'ghost', title: 'Ideas & drafts', 'aria-label': 'Ideas & drafts', onclick: () => openIdeas(p.id) }, ico('lightbulb')),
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
  // A potential connection gets the outreach dialog instead, with `how` and `note` as starting values.
  function openLog(id, { type = '', how, note, onDone } = {}) {
    const p = byId(id);
    if (!p) return;
    if (p.prospect) return openOutreach(p, { how, note, onDone });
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

  // ---------- outreach to potential connections ----------
  // Email, today, and their usual follow-up interval are already filled in and the button has focus, so logging
  // an email is just Enter.
  const dlgOutreach = $('#dlg-outreach');
  const fo = $('#form-outreach');
  let outreachCtx = null; // { id, onDone }

  // The "3 days … Custom" picker, used in this dialog and in the person form.
  function setFollowUp(form, days) {
    const sel = form.elements.followUpPreset, v = String(days);
    const preset = [...sel.options].some(o => o.value === v);
    sel.value = preset ? v : 'custom';
    form.elements.followUpCustom.value = preset ? '' : v;
    updateFollowUpCustom(form);
  }
  function updateFollowUpCustom(form) {
    const custom = form.elements.followUpPreset.value === 'custom', input = form.elements.followUpCustom;
    input.hidden = !custom;
    input.required = custom && !input.closest('label').hidden; // a hidden required field would block Save
  }
  const readFollowUp = form => Number(form.elements.followUpPreset.value === 'custom' ? form.elements.followUpCustom.value : form.elements.followUpPreset.value);

  function openOutreach(p, { how = 'Email', note = '', onDone } = {}) {
    outreachCtx = { id: p.id, onDone };
    fo.reset();
    $('#outreach-title').textContent = `Log outreach to ${p.firstName}`;
    fo.elements.how.value = how;
    fo.elements.date.value = S.todayISO();
    fo.elements.date.max = S.todayISO();
    fo.elements.note.value = note;
    setFollowUp(fo, p.followUpDays);
    dlgOutreach.showModal();
    fo.querySelector('button[type=submit]').focus();
  }

  fo.addEventListener('change', e => {
    if (e.target.name !== 'followUpPreset') return;
    updateFollowUpCustom(fo);
    if (!fo.elements.followUpCustom.hidden) fo.elements.followUpCustom.focus();
  });

  fo.addEventListener('submit', e => {
    e.preventDefault();
    const p = byId(outreachCtx?.id);
    if (!p) return dlgOutreach.close();
    const entry = { id: S.uid(), date: fo.elements.date.value, type: fo.elements.how.value, note: fo.elements.note.value.trim(), outreach: true };
    const prev = { history: p.history, followUpDays: p.followUpDays };
    p.history = [...p.history, entry].sort((a, b) => a.date.localeCompare(b.date)).slice(-50);
    p.followUpDays = readFollowUp(fo);
    p.updatedAt = new Date().toISOString();
    persistAnimated();
    flashRow(p.id);
    syncPersonForm(p);
    refreshTouchViews(p);
    dlgOutreach.close();
    const done = outreachCtx.onDone;
    outreachCtx = null;
    if (done) done();
    toast(`Logged outreach to ${p.firstName}. ${dueLabel(p)}`, {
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
    if (!dlgPerson.open || editingId !== p.id) return;
    fp.lastTouch.value = p.lastTouch || '';
    if (p.prospect) { setFollowUp(fp, p.followUpDays); updateContactFields(p); }
  }
  function refreshTouchViews(p) {
    if (dlgPerson.open && editingId === p.id) renderTimeline(p);
    if (dlgIdeas.open && ideasState.id === p.id) renderHistory(p);
  }

  function renderTimeline(p) {
    $('#person-touches').hidden = false;
    $('#btn-person-log span').textContent = p.prospect ? 'Log outreach' : 'Log touchpoint';
    const items = [...p.history].reverse().map(x =>
      h('li', {},
        h('span', { class: 'd', title: x.date }, shortDate(x.date)),
        h('span', { class: 't' }, x.type, x.outreach ? h('span', { class: 'tag-o' }, ' · outreach') : null),
        h('button', { type: 'button', class: 'ghost x', title: 'Delete this touchpoint', 'aria-label': 'Delete this touchpoint', onclick: () => deleteTouch(p, x.id) }, ico('x', { size: 14 })),
        x.note ? h('span', { class: 'n' }, x.note) : null));
    $('#person-touch-list').replaceChildren(...(items.length ? items
      : [h('li', {}, h('span', { class: 'empty-t' }, p.prospect ? 'No outreach logged yet.' : 'No touchpoints logged yet.'))]));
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
    cfg.addBtn.dispatchEvent(new Event('input', { bubbles: true })); // lets the Settings form autosave the removal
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

  // A potential connection uses the same form with Where you met / Date met / Your ask instead of the
  // touchpoint schedule, level, Build/Maintain and interests. Hidden fields keep their values.
  let editingProspect = false;
  function setFormKind(prospect) {
    editingProspect = prospect;
    fp.querySelectorAll('.net-only').forEach(el => (el.hidden = prospect));
    fp.querySelectorAll('.prospect-only').forEach(el => (el.hidden = !prospect));
    setMeetingFields(false);
  }
  // Contact by matters until the first outreach; after that the follow-up frequency takes its place.
  function updateContactFields(p) {
    const contacted = !!p && S.outreachOf(p).count > 0;
    $('#contact-by-field').hidden = !editingProspect || contacted;
    $('#follow-up-field').hidden = !editingProspect || !contacted;
    updateFollowUpCustom(fp);
  }
  // Moving to the network asks about the meeting, which becomes the last touchpoint.
  function setMeetingFields(on) {
    $('#meeting-fields').hidden = !on;
    if (on) $('#last-touch-field').hidden = true;
    fp.elements.meetType.required = fp.elements.meetDate.required = on;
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
    setFollowUp(fp, v.followUpDays || 7);
    updateContactFields(isProspect ? p : null);
    if (p) renderTimeline(p);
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
    if (e.target.name === 'followUpPreset') updateFollowUpCustom(fp);
  });

  fp.addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(fp);
    const raw = Object.fromEntries(fd.entries());
    raw.frequencyDays = raw.frequencyPreset === 'custom' ? raw.frequencyCustom : raw.frequencyPreset;
    raw.followUpDays = readFollowUp(fp);
    raw.jobs = readRepeat(REPEAT.jobs);
    raw.orgs = readRepeat(REPEAT.orgs);
    raw.student = fp.elements.student.checked;
    raw.prospect = editingProspect;
    const existing = editingId ? byId(editingId) : null;
    if (existing) {
      raw.id = existing.id; raw.createdAt = existing.createdAt; raw.history = existing.history;
    }
    if (promoting && existing) {
      // The meeting is their first network touchpoint; outreach stays in the history before it.
      raw.history = [...existing.history, { id: S.uid(), date: raw.meetDate, type: raw.meetType, note: raw.meetNote }];
      raw.lastTouch = raw.history.map(x => x.date).sort().pop();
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

  // Potential → Network, once you've actually met. The form asks what the meeting was and switches to the full
  // network version (level, touchpoint frequency, Build/Maintain, interests) with starting values filled in, and
  // its button reads "Move to network".
  // Nothing changes until that's clicked; Cancel leaves them in Potential connections.
  let promoting = null; // the prospect as it was before the move, for Undo
  function enterPromote() {
    const p = byId(editingId);
    if (!p || !p.prospect) return;
    promoting = { ...p };
    setFormKind(false); // shows the network fields, hides Where you met / Date met / ask (their values are kept)
    updateContactFields(null);
    setMeetingFields(true);
    $('#person-title').textContent = `Move ${fullName(p)} to your network`;
    $('#btn-delete').hidden = true;
    $('#person-touches').hidden = true;
    submitBtn.textContent = 'Move to network';
    // Starting values: a meeting today with a new connection, next touchpoint in a quarter.
    fp.querySelector('input[name=level][value="1"]').checked = true;
    fp.querySelector('input[name=mode][value="build"]').checked = true;
    fp.elements.meetDate.value = fp.elements.meetDate.max = S.todayISO();
    fp.frequencyPreset.value = '90';
    fp.frequencyCustom.value = '';
    updateFreqCustom();
    updateLevelHint();
    dlgPerson.scrollTop = 0; // the meeting fields are at the top
    fp.elements.meetType.focus();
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
    // A business card usually means you just met: offer today as the date met for a potential connection.
    if (d.dateMet && editingProspect) fieldRow('metDate', 'Date met', d.dateMet, cur('metDate'));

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
    if (on('metDate')) { fp.elements.metDate.value = d.dateMet; filled.push('date met'); }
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
      dateMet: S.todayISO(),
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
  const ideasState = { id: null, ideas: [], selected: null, seen: [], options: [], note: '', option: null, optionsFor: null, run: 0 };
  const DRAFT_BTNS = ['#btn-draft', '#btn-angles', '#btn-redraft'];

  // What you've pasted, typed and drafted for each person, kept until the page is reloaded (never saved to disk).
  // drafts: [{ label, subject, hasSubject, body, feedback, idea, option, tone, context }]; `at` is the one on screen.
  const draftSessions = new Map();
  function draftSession(id) {
    if (!draftSessions.has(id)) draftSessions.set(id, { context: '', ask: '', feedback: '', drafts: [], at: -1 });
    return draftSessions.get(id);
  }
  const contextText = () => $('#ideas-focus').value.trim();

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
    ideasState.run++; // anything still loading belongs to the previous visit
    dlgIdeas.querySelectorAll('.draft-skeleton').forEach(el => el.remove());
    for (const b of ['#btn-gen-ideas', ...DRAFT_BTNS]) $(b).disabled = false;
    $('#ideas-list').removeAttribute('aria-busy');
    $('#btn-gen-ideas').textContent = 'Suggest ideas';
    $('#ideas-name').textContent = fullName(p);
    const d = S.dueInfo(p);
    $('#ideas-sub').textContent = (p.prospect
      ? [p.jobs.map(j => S.jobLabel(j)).join(' & '), 'Potential connection',
         p.metAt ? `met at ${p.metAt}` : null, p.metDate ? `on ${p.metDate}` : "haven't met", outreachLabel(p), dueLabel(p)]
      : [p.jobs.map(j => S.jobLabel(j)).join(' & '), p.relationship, `Level ${p.level}`,
         `last touch ${S.sinceLabel(p)}`, d.label.toLowerCase()]
    ).filter(Boolean).join(' · ');
    // Potential connections get first-contact or follow-up ideas, so there's no Build/Maintain choice.
    $('#ideas-mode').hidden = p.prospect;
    dlgIdeas.querySelector(`input[name=ideasMode][value="${p.prospect ? 'build' : p.mode}"]`).checked = true;
    const session = draftSession(id);
    $('#ideas-focus').value = session.context;
    $('#ideas-custom').value = session.ask;
    $('#draft-feedback').value = session.feedback;
    setContextExpanded(false);
    $('#ideas-list').replaceChildren();
    $('#ideas-status').replaceChildren();
    clearOptions();
    updateOptionsBox();
    $('#draft-status').replaceChildren();
    renderDraft();
    $('#draft-examples-text').value = '';
    $('#draft-examples').open = false;
    $('#draft-tone').value = defaultTone(p);
    updateExamplesSource();
    renderHistory(p);
    updateCopyPrompts();
    dlgIdeas.showModal();
    updateContext(); // measures the box, so it has to be on screen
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
        onclick: () => { ideasState.selected = i; $('#ideas-custom').value = draftSession(ideasState.id).ask = ''; renderIdeas(); },
      },
        h('span', { class: 't' }, idea.title),
        h('span', { class: 'meta' }, `${idea.channel.replace('_', ' ')} · ${idea.effort} effort`),
        h('span', { class: 'd' }, idea.description),
        h('span', { class: 'w' }, idea.why))));
    updateOptionsBox();
  }

  // ---------- real options (web search) ----------
  // Offered for ideas that involve going somewhere: in-person / other ideas, or a plan you typed yourself (not when
  // what you typed is clearly a piece of writing).
  const WRITING = /\b(comment|e-?mail|linkedin|post|repl(y|ies)|message|dm|thank|congrat|follow[- ]?up)/i;
  const canSearch = idea => !!idea && (typeof idea === 'string' ? !WRITING.test(idea) : idea.channel === 'in_person' || idea.channel === 'other');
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
      const out = await NT.ai.findOptions(p, S.getSettings(), currentMode(), idea, contextText());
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
    copy(NT.prompts.optionsCopyPrompt(p, S.getSettings(), currentMode(), idea, contextText()), $('#btn-copy-options-prompt'));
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
  // Enter drafts straight away: no ideas step needed.
  $('#ideas-custom').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('#btn-draft').click(); }
  });
  $('#ideas-custom').addEventListener('input', () => {
    draftSession(ideasState.id).ask = $('#ideas-custom').value;
    if ($('#ideas-custom').value.trim() && ideasState.selected != null) { ideasState.selected = null; renderIdeas(); }
    else updateOptionsBox();
  });

  $('#btn-gen-ideas').addEventListener('click', async () => {
    const p = byId(ideasState.id);
    const btn = $('#btn-gen-ideas'), st = $('#ideas-status'), run = ideasState.run;
    setBusy(btn, st, true, 'Thinking of ideas…');
    const list = $('#ideas-list');
    list.replaceChildren(...skeletonIdeas(5));
    list.setAttribute('aria-busy', 'true');
    try {
      const ideas = await NT.ai.suggestIdeas(p, S.getSettings(), currentMode(), contextText(), ideasState.seen);
      if (run !== ideasState.run) return; // the dialog was reopened, maybe for someone else
      ideasState.ideas = ideas;
      ideasState.seen.push(...ideasState.ideas.map(i => i.title));
      ideasState.seen = ideasState.seen.slice(-40);
      ideasState.selected = null;
      renderIdeas({ enter: true });
      setBusy(btn, st, false);
      btn.textContent = 'New ideas';
      st.textContent = 'Pick one, then draft a message.';
    } catch (err) {
      if (run !== ideasState.run) return;
      renderIdeas(); // put back what was there
      setBusy(btn, st, false);
      showError(st, err);
    } finally {
      if (run === ideasState.run) list.removeAttribute('aria-busy');
    }
  });

  $('#btn-copy-ideas-prompt').addEventListener('click', () => {
    const p = byId(ideasState.id);
    copy(NT.prompts.ideasCopyPrompt(p, S.getSettings(), currentMode(), contextText(), ideasState.seen), $('#btn-copy-ideas-prompt'));
  });

  // ---------- context box ----------
  const CONTEXT_WARN_WORDS = 3000;
  const INPUT_PRICE = { 'claude-opus-5-5': 4, 'claude-sonnet-5-5': 2, 'claude-haiku-5-5': 0.1 }; // $ per million tokens
  function updateContext() {
    const box = $('#ideas-focus'), text = box.value.trim();
    const words = NT.prompts.wordCount(text), n = x => x.toLocaleString();
    $('#context-count').textContent = text ? `${n(words)} word${words === 1 ? '' : 's'} · ${n(text.length)} characters` : '';
    $('#btn-context-clear').hidden = !box.value;
    if (!CSS.supports('field-sizing', 'content')) { box.style.height = 'auto'; box.style.height = box.scrollHeight + 2 + 'px'; }
    $('#btn-context-expand').hidden = !box.classList.contains('expanded') && box.scrollHeight <= box.clientHeight + 1;

    const warn = $('#context-warn');
    const sent = NT.prompts.trimContext(text);
    warn.hidden = words <= CONTEXT_WARN_WORDS && !sent.trimmed;
    if (warn.hidden) { warn.textContent = ''; return; }
    // About 4 characters a token; the first read costs 25% extra because it's also saved to the cache.
    const cents = sent.text.length / 4 * (INPUT_PRICE[S.getSettings().draftModel] || 2) * 1.25 / 1e6 * 100;
    const cost = cents < 1 ? 'less than 1¢' : `about ${Math.round(cents)}¢`;
    warn.textContent = sent.trimmed
      ? `Too long to send in full: the middle will be left out, keeping about ${n(Math.round(NT.prompts.wordCount(sent.text) / 100) * 100)} words from the start and end. That adds ${cost} to the first draft. For better results, cut it down to the part you care about.`
      : `Long context: this adds ${cost} to the first draft, and much less to redrafts within 5 minutes.`;
  }
  function setContextExpanded(on) {
    $('#ideas-focus').classList.toggle('expanded', on);
    const btn = $('#btn-context-expand');
    btn.textContent = on ? 'Collapse' : 'Expand';
    btn.setAttribute('aria-expanded', on);
  }
  $('#ideas-focus').addEventListener('input', () => { draftSession(ideasState.id).context = $('#ideas-focus').value; updateContext(); });
  $('#btn-context-expand').addEventListener('click', () => {
    setContextExpanded(!$('#ideas-focus').classList.contains('expanded'));
    updateContext();
  });
  $('#btn-context-clear').addEventListener('click', () => {
    const id = ideasState.id, old = $('#ideas-focus').value;
    const put = text => {
      draftSession(id).context = text;
      if (ideasState.id === id) { $('#ideas-focus').value = text; updateContext(); }
    };
    setContextExpanded(false);
    put('');
    $('#ideas-focus').focus();
    if (old.trim().length > 200) toast('Context cleared', { label: 'Undo', fn: () => put(old) });
  });

  // ---------- drafts ----------
  const MAX_PREVIOUS = 5; // earlier drafts sent with a redraft
  const currentDraft = () => { const s = draftSession(ideasState.id); return s.drafts[s.at] || null; };

  function renderDraft() {
    const { drafts, at } = draftSession(ideasState.id), d = drafts[at];
    $('#draft-out').hidden = !d;
    if (!d) return;
    $('#draft-subject').value = d.subject;
    $('#draft-subject').hidden = !d.hasSubject;
    $('#draft-body').value = d.body;
    $('#draft-nav').hidden = drafts.length < 2;
    $('#draft-count').textContent = `${at + 1} of ${drafts.length}`;
    $('#draft-label').textContent = d.label;
    $('#btn-draft-prev').disabled = at === 0;
    $('#btn-draft-next').disabled = at === drafts.length - 1;
  }
  function stepDraft(by) {
    const s = draftSession(ideasState.id);
    s.at = Math.max(0, Math.min(s.drafts.length - 1, s.at + by));
    renderDraft();
  }
  $('#btn-draft-prev').addEventListener('click', () => stepDraft(-1));
  $('#btn-draft-next').addEventListener('click', () => stepDraft(1));
  // Edits belong to the version on screen, so they're still there when you flip back.
  $('#draft-subject').addEventListener('input', () => { const d = currentDraft(); if (d) d.subject = $('#draft-subject').value; });
  $('#draft-body').addEventListener('input', () => { const d = currentDraft(); if (d) d.body = $('#draft-body').value; });
  $('#draft-feedback').addEventListener('input', () => { draftSession(ideasState.id).feedback = $('#draft-feedback').value; });
  $('#draft-feedback').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('#btn-redraft').click(); }
  });

  // The request for what's in the dialog now. A redraft falls back to the idea behind the draft on screen, for when
  // the idea list has been refreshed or the dialog reopened since.
  function draftOptions({ redraft = false } = {}) {
    const chosen = chosenIdea(), onScreen = currentDraft();
    const idea = chosen || (redraft && onScreen ? onScreen.idea : null);
    if (!idea) { showError($('#draft-status'), new Error('Type what you want to write, or pick a suggested idea first.')); return null; }
    return { idea, option: chosen ? selectedOption() : onScreen.option, tone: $('#draft-tone').value, examples: currentExamples().text, context: contextText() };
  }

  // Earlier drafts of the same thing, so the next one is different. Draft message only counts drafts made with the same
  // tone and context (change either and it starts fresh); Redraft counts them all.
  function previousDrafts(session, opts, redraft) {
    const same = session.drafts.filter(d => ideaKey(d.idea) === ideaKey(opts.idea)
      && (redraft || (d.tone === opts.tone && d.context === opts.context)));
    const onScreen = session.drafts[session.at];
    let list = same.slice(-MAX_PREVIOUS);
    if (redraft && same.includes(onScreen) && !list.includes(onScreen)) list = [onScreen, ...list.slice(1)];
    return list.map(d => ({ subject: d.subject, body: d.body, feedback: d.feedback, current: d === onScreen }));
  }

  async function runDraft(btn, { redraft = false, count = 1, busy }) {
    const p = byId(ideasState.id), session = draftSession(p.id), run = ideasState.run;
    const st = $('#draft-status');
    const opts = draftOptions({ redraft });
    if (!opts) return;
    const feedback = redraft ? $('#draft-feedback').value.trim() : '';
    const previous = previousDrafts(session, opts, redraft);
    setBusy(btn, st, true, busy);
    for (const b of DRAFT_BTNS) $(b).disabled = true;
    const out = $('#draft-out'), skel = skeletonDraft();
    out.before(skel);
    out.hidden = true;
    try {
      const made = await NT.ai.draftMessages(p, S.getSettings(), currentMode(), { ...opts, previous, feedback, count });
      session.at = session.drafts.length; // show the first new one
      session.drafts.push(...made.map(d => ({
        label: d.label || '', subject: d.subject || '', hasSubject: !!d.subject, body: d.body, feedback,
        idea: opts.idea, option: opts.option, tone: opts.tone, context: opts.context,
      })));
      if (feedback && session.feedback.trim() === feedback) session.feedback = ''; // done; it stays noted on the draft
      if (ideasState.id === p.id) $('#draft-feedback').value = session.feedback;
      if (run !== ideasState.run) return;
      setBusy(btn, st, false);
      st.textContent = made.length > 1 ? `${made.length} angles: flip through them with the arrows.` : 'Edit as needed, then copy and send.';
    } catch (err) {
      if (run !== ideasState.run) return;
      setBusy(btn, st, false);
      showError(st, err);
    } finally {
      skel.remove();
      if (run === ideasState.run) for (const b of DRAFT_BTNS) $(b).disabled = false;
      // If someone else's dialog is open by now, the draft waits in this person's session.
      if (ideasState.id === p.id) renderDraft();
    }
  }
  $('#btn-draft').addEventListener('click', e => runDraft(e.currentTarget, { busy: 'Drafting…' }));
  $('#btn-angles').addEventListener('click', e => runDraft(e.currentTarget, { count: 3, busy: 'Drafting 3 angles…' }));
  $('#btn-redraft').addEventListener('click', e => runDraft(e.currentTarget, { redraft: true, busy: 'Redrafting…' }));

  $('#btn-copy-draft-prompt').addEventListener('click', () => {
    const p = byId(ideasState.id);
    const opts = draftOptions();
    if (!opts) return;
    $('#draft-status').replaceChildren();
    copy(NT.prompts.draftCopyPrompt(p, S.getSettings(), currentMode(), opts), $('#btn-copy-draft-prompt'));
  });

  $('#btn-copy-draft').addEventListener('click', () => {
    const subj = $('#draft-subject').value.trim();
    const body = $('#draft-body').value;
    copy(subj && !$('#draft-subject').hidden ? `Subject: ${subj}\n\n${body}` : body, $('#btn-copy-draft'));
  });

  $('#btn-log-sent').addEventListener('click', () => {
    const idea = currentDraft()?.idea || chosenIdea();
    const channel = typeof idea === 'string'
      ? (idea.match(/\b(linkedin|e-?mail|text)\b/i)?.[0] || '').toLowerCase().replace('-', '') : idea?.channel;
    const type = idea ? (typeof idea === 'string' ? idea : idea.title) : 'Sent message';
    // For a potential connection: how it was sent comes from the idea's channel, and the idea goes in the notes.
    const how = { email: 'Email', linkedin: 'LinkedIn message', text: 'Text', call: 'Call', video_call: 'Call', in_person: 'In person', other: 'Other' }[channel];
    openLog(ideasState.id, { type: type.slice(0, 100), how, note: idea ? type : '', onDone: () => dlgIdeas.close() });
  });

  // ---------- settings ----------
  // A sidebar of sections (Profile, Resume, Writing style, AI) and one content pane. Fields save themselves: 500 ms
  // after the last change, and right away when you leave a field. The header shows Saving… / Saved, or an error with
  // Retry; what you typed stays on screen either way (optimistic). The API key is the exception: it has its own Save
  // button, so a half-typed key is never stored and used.
  const dlgSettings = $('#dlg-settings');
  const fs = $('#form-settings');
  const SECTION_KEY = 'nt.settings.section.v1'; // last section you opened (this browser only)
  const SECTIONS = ['profile', 'resume', 'writing', 'ai'];
  const SECTION_NAMES = { profile: 'Profile', resume: 'Resume', writing: 'Writing style', ai: 'AI' };
  const narrow = window.matchMedia('(max-width: 640px)');
  const navTabs = [...fs.querySelectorAll('.settings-nav [role=tab]')];
  let section = (() => {
    try { const s = localStorage.getItem(SECTION_KEY); return SECTIONS.includes(s) ? s : 'profile'; } catch { return 'profile'; }
  })();

  function showSection(name) {
    section = name;
    try { localStorage.setItem(SECTION_KEY, name); } catch {}
    for (const t of navTabs) {
      const on = t.dataset.section === name;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1; // roving tab stop: Tab enters the list once, arrows move within it
    }
    fs.querySelectorAll('.settings-section').forEach(s => (s.hidden = s.dataset.section !== name));
    $('.settings-title-section').textContent = SECTION_NAMES[name];
    $('.settings-pane').scrollTop = 0;
    autoGrowAll(); // textareas in a hidden section couldn't measure themselves
  }

  // Narrow screens: the section list comes first; picking one slides its content in with a back button. Entering a
  // section adds a history entry, so the browser's back gesture (swipe-back, Android predictive back) returns to the
  // list instead of leaving the page. Esc there also goes back to the list first.
  let pushedSection = false;
  const setView = view => { fs.dataset.view = view; };
  function enterSection(name) {
    showSection(name);
    if (!narrow.matches) return;
    setView('section');
    if (!pushedSection) { history.pushState({ settingsSection: name }, ''); pushedSection = true; }
    fs.querySelector('.settings-section:not([hidden]) input, .settings-section:not([hidden]) textarea, .settings-section:not([hidden]) button')?.focus({ preventScroll: true });
  }
  function backToList() {
    if (pushedSection) history.back(); // popstate below does the rest
    else setView('list');
  }
  window.addEventListener('popstate', () => {
    if (!pushedSection) return;
    pushedSection = false;
    setView('list');
    navTabs.find(t => t.dataset.section === section)?.focus();
  });
  $('.settings-back').addEventListener('click', backToList);
  dlgSettings.addEventListener('cancel', e => {
    if (narrow.matches && fs.dataset.view === 'section') { e.preventDefault(); backToList(); }
  });
  narrow.addEventListener('change', () => setView(narrow.matches ? 'list' : 'section'));

  navTabs.forEach(t => t.addEventListener('click', () => enterSection(t.dataset.section)));
  // Arrow keys move through the sections (and open them on wide screens, where the content is beside the list).
  fs.querySelector('.settings-nav').addEventListener('keydown', e => {
    const i = navTabs.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: navTabs.length - 1 }[e.key];
    if (i < 0 || to === undefined) return;
    e.preventDefault();
    const t = navTabs[(to + navTabs.length) % navTabs.length];
    if (!narrow.matches) showSection(t.dataset.section);
    t.focus();
  });

  // ----- autosave -----
  const statusEl = $('#settings-status');
  let saveTimer = 0, statusTimer = 0, dirty = false;
  function setStatus(kind) {
    clearTimeout(statusTimer);
    statusEl.className = 'settings-status ' + kind;
    if (kind === 'saving') statusEl.replaceChildren('Saving…');
    else if (kind === 'saved') {
      statusEl.replaceChildren(ico('check', { size: 14 }), 'Saved');
      statusTimer = setTimeout(() => statusEl.classList.add('fade'), 1800);
    } else if (kind === 'error') {
      statusEl.replaceChildren(h('span', {}, "Couldn't save"), h('button', { type: 'button', class: 'ghost', onclick: () => { dirty = true; saveNow(); } }, 'Retry'));
    } else statusEl.replaceChildren();
  }
  function collectSettings() {
    const prev = S.getSettings();
    const v = name => (fs.elements[name]?.value || '').trim();
    const resume = fs.elements.resume.value.trim();
    return {
      ...prev, // keeps the saved API key and anything this form doesn't show
      name: v('name'), location: v('location'), interests: v('interests'), goal: v('goal'), bio: v('bio'),
      // Student details are kept when unchecked (so re-checking restores them) but only used while checked.
      student: fs.elements.student.checked, university: v('university'), major: v('major'),
      jobs: readRepeat(REPEAT.myJobs).slice(0, 3),
      orgs: readRepeat(REPEAT.myOrgs).filter(o => o.name).slice(0, 3),
      role: '', // replaced by the work rows
      examples: readExamples(),
      resume,
      resumeUpdatedAt: resume !== (prev.resume || '').trim() ? new Date().toISOString() : prev.resumeUpdatedAt,
      draftModel: fs.elements.draftModel.value, lightModel: fs.elements.lightModel.value,
    };
  }
  function saveNow() {
    clearTimeout(saveTimer);
    if (!dirty) return;
    const prev = S.getSettings();
    try {
      S.saveSettings(collectSettings());
    } catch {
      setStatus('error'); // the form keeps what you typed; Retry saves it again
      return;
    }
    dirty = false;
    setStatus('saved');
    afterSettingsChange(prev);
  }
  function scheduleSave() {
    dirty = true;
    setStatus('saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 500);
  }
  // Keep the rest of the app in step with what was just saved.
  function afterSettingsChange(prev) {
    const now = S.getSettings();
    if (dlgIdeas.open) { updateExamplesSource(); updateCopyPrompts(); }
    if (now.goal !== prev.goal) { rankMsg = null; render(); }
    updateResumeStatus();
  }
  const skipAutosave = t => !!t.closest?.('[data-noautosave]') || t.name === 'exTone';
  fs.addEventListener('input', e => { if (!skipAutosave(e.target)) scheduleSave(); });
  fs.addEventListener('change', e => { if (!skipAutosave(e.target)) scheduleSave(); });
  fs.addEventListener('focusout', () => { if (dirty) saveNow(); });
  fs.addEventListener('submit', e => { e.preventDefault(); saveNow(); }); // Enter in a field saves; it doesn't close
  dlgSettings.addEventListener('close', () => {
    if (dirty) saveNow();
    if (pushedSection) { pushedSection = false; history.back(); }
  });

  // ----- auto-growing textareas (CSS field-sizing where supported, measured otherwise) -----
  const canFieldSize = CSS.supports('field-sizing', 'content');
  function autoGrow(ta) {
    if (canFieldSize || !ta.offsetParent) return;
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 2 + 'px';
  }
  const autoGrowAll = () => fs.querySelectorAll('textarea.autogrow').forEach(autoGrow);
  fs.addEventListener('input', e => { if (e.target.matches?.('textarea.autogrow')) autoGrow(e.target); });

  // ----- interests as tag chips -----
  // Type and press Enter or a comma to add; × or Backspace removes. Pasted lists are split on commas, semicolons and
  // new lines, trimmed, and de-duplicated (ignoring case). Stored as the same comma-separated text as before.
  function chipInput(hidden, box) {
    const entry = box.querySelector('input');
    let items = [];
    const split = text => String(text || '').split(/[,;\n]/).map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const has = t => items.some(x => x.toLowerCase() === t.toLowerCase());
    function commit() {
      hidden.value = items.join(', ');
      hidden.dispatchEvent(new Event('input', { bubbles: true }));
    }
    function draw() {
      box.querySelectorAll('.chip').forEach(c => c.remove());
      items.forEach((t, i) => entry.before(h('span', { class: 'chip' }, h('span', {}, t),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove ${t}`, onclick: () => remove(i) }, ico('x', { size: 12 })))));
    }
    function add(text) {
      let changed = false;
      for (const t of split(text)) if (!has(t)) { items.push(t); changed = true; }
      entry.value = '';
      if (changed) { draw(); commit(); }
    }
    function remove(i) { items.splice(i, 1); draw(); commit(); entry.focus(); }
    entry.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ',' || e.key === ';') { e.preventDefault(); add(entry.value); }
      else if (e.key === 'Backspace' && !entry.value && items.length) { e.preventDefault(); remove(items.length - 1); }
    });
    entry.addEventListener('input', () => { if (/[,;\n]/.test(entry.value)) add(entry.value); }); // pasted lists
    entry.addEventListener('blur', () => { if (entry.value.trim()) add(entry.value); });
    box.addEventListener('mousedown', e => { if (e.target === box) { e.preventDefault(); entry.focus(); } });
    return {
      set(text) { items = []; for (const t of split(text)) if (!has(t)) items.push(t); entry.value = ''; hidden.value = items.join(', '); draw(); },
    };
  }
  const interests = chipInput(fs.elements.interests, $('#interests-chips'));

  // ----- writing examples: one card per example, per tone -----
  let exState = { friendly: [], professional: [], casual: [] };
  const exTone = () => fs.querySelector('input[name=exTone]:checked').value;
  const EX_PLACEHOLDER = {
    friendly: 'Hey Jake! Great seeing you at the career fair…',
    professional: 'Hi Dr. Patel, thank you again for taking the time…',
    casual: 'you down for volleyball saturday?',
  };
  const readExamples = () => Object.fromEntries(S.TONES.map(t => [t, exState[t].map(x => x.trim()).filter(Boolean)]));
  function updateExampleCounts() {
    for (const t of S.TONES) {
      const n = exState[t].filter(x => x.trim()).length;
      fs.querySelector(`input[name=exTone][value=${t}] + span .count`).textContent = n ? String(n) : '';
    }
  }
  function renderExamples({ focusLast = false } = {}) {
    const tone = exTone(), list = exState[tone];
    const cards = list.map((text, i) => {
      const ta = h('textarea', { class: 'autogrow', rows: 3, placeholder: EX_PLACEHOLDER[tone], 'aria-label': `${TONE_LABEL[tone]} example ${i + 1}` });
      ta.value = text;
      ta.addEventListener('input', () => { list[i] = ta.value; updateExampleCounts(); }); // runs before the form's autosave
      return h('div', { class: 'ex-card' },
        h('div', { class: 'ex-card-head' },
          h('span', { class: 'hint' }, `Example ${i + 1}`),
          h('button', {
            type: 'button', class: 'ghost icon-btn ex-x', title: 'Remove this example', 'aria-label': `Remove example ${i + 1}`,
            onclick: () => { list.splice(i, 1); renderExamples(); scheduleSave(); },
          }, ico('x', { size: 14 }))),
        ta);
    });
    $('#ex-list').replaceChildren(...(cards.length ? cards
      : [h('p', { class: 'hint ex-empty' }, `No ${TONE_LABEL[tone].toLowerCase()} examples yet. Drafts in this tone use a default style.`)]));
    updateExampleCounts();
    autoGrowAll();
    if (focusLast) $('#ex-list .ex-card:last-child textarea')?.focus();
  }
  fs.querySelectorAll('input[name=exTone]').forEach(r => r.addEventListener('change', () => renderExamples()));
  $('#btn-ex-add').addEventListener('click', () => { exState[exTone()].push(''); renderExamples({ focusLast: true }); });

  // ----- student details -----
  function updateMyStudentFields() { $('#my-student-fields').hidden = !fs.elements.student.checked; }
  fs.elements.student.addEventListener('change', updateMyStudentFields);

  // ----- AI: API key and model -----
  const keyInput = $('#api-key'), keySave = $('#btn-key-save'), keyRemove = $('#btn-key-remove'), keyResult = $('#key-result');
  function keyUI() {
    const saved = S.getSettings().apiKey || '', typed = keyInput.value.trim();
    const same = !!typed && typed === saved;
    keySave.textContent = same ? 'Test key' : 'Save key';
    keySave.classList.toggle('primary', !same);
    keySave.disabled = !typed;
    keyRemove.hidden = !saved;
  }
  function keyMessage(kind = '', text = '') {
    keyResult.className = 'key-result ' + kind;
    const mark = kind === 'ok' ? ico('check', { size: 14 }) : kind === 'bad' ? ico('x', { size: 14 }) : kind === 'busy' ? h('span', { class: 'spinner' }) : null;
    keyResult.replaceChildren(...[mark, text].filter(Boolean));
  }
  let keyRun = 0;
  async function testKey(key) {
    const run = ++keyRun;
    keyMessage('busy', 'Checking…');
    try {
      const r = await NT.ai.testKey(key, [fs.elements.draftModel.value, fs.elements.lightModel.value]);
      if (run === keyRun) keyMessage(r.ok ? 'ok' : 'bad', r.ok ? 'Valid' : `Invalid: ${r.reason}`);
    } catch (err) {
      if (run === keyRun) keyMessage('bad', err.message || String(err));
    }
  }
  keyInput.addEventListener('input', () => { keyRun++; keyUI(); keyMessage(); });
  keyInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!keySave.disabled) keySave.click(); } });
  $('#btn-key-show').addEventListener('click', e => {
    const btn = e.currentTarget, show = keyInput.type === 'password';
    keyInput.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', show);
    btn.setAttribute('aria-label', show ? 'Hide key' : 'Show key');
    btn.replaceChildren(ico(show ? 'eye-off' : 'eye'));
  });
  // Save (and check) the key. Saving is explicit so a half-typed key is never stored: the AI features would start
  // using it straight away, and the Copy prompt buttons hide as soon as any key is saved.
  keySave.addEventListener('click', () => {
    const key = keyInput.value.trim();
    if (!key) return;
    const prev = S.getSettings();
    if (key !== prev.apiKey) {
      try { S.saveSettings({ ...prev, apiKey: key }); }
      catch { keyMessage('bad', "Couldn't save the key in this browser. Try again."); return; }
      keyInput.value = key;
      keyUI();
      setStatus('saved');
      afterSettingsChange(prev);
    }
    testKey(key);
  });
  keyRemove.addEventListener('click', () => {
    const prev = S.getSettings();
    try { S.saveSettings({ ...prev, apiKey: '' }); } catch { keyMessage('bad', "Couldn't remove the key. Try again."); return; }
    keyRun++;
    keyInput.value = '';
    keyUI();
    keyMessage();
    afterSettingsChange(prev);
    toast('API key removed', {
      label: 'Undo',
      fn: () => {
        const cur = S.getSettings();
        S.saveSettings({ ...cur, apiKey: prev.apiKey });
        if (dlgSettings.open) { keyInput.value = prev.apiKey; keyUI(); }
        afterSettingsChange(cur);
      },
    });
  });

  const MODEL_HINTS = { // [what it's like, per draft, per other request]
    'claude-opus-5-5': ['Best quality', '~4¢', '~2–3¢'],
    'claude-sonnet-5-5': ['Balanced', '~2¢', '~1¢'],
    'claude-haiku-5-5': ['Cheapest', '<1¢', '<1¢'],
  };
  function updateModelHints() {
    const draft = MODEL_HINTS[fs.elements.draftModel.value] || ['', '', ''];
    const light = MODEL_HINTS[fs.elements.lightModel.value] || ['', '', ''];
    const num = t => h('span', { class: 'num' }, t);
    $('#draft-model-hint').replaceChildren('Ideas and drafts. ', draft[0], ' · ', num(draft[1]), ' per draft');
    $('#light-model-hint').replaceChildren('Goal ranking, business cards and finding real options. ', light[0], ' · ', num(light[2]), ' per request, plus 1¢ per web search');
  }
  for (const sel of [fs.elements.draftModel, fs.elements.lightModel]) {
    sel.addEventListener('change', () => { updateModelHints(); keyRun++; keyMessage(); }); // a test result was for the old models
  }

  // ----- open -----
  function fillSettings() {
    const s = S.getSettings();
    // Older settings had one "Role / school" string; show it as the first work row until saved.
    const myJobs = Array.isArray(s.jobs) && s.jobs.length ? s.jobs : s.role ? [{ title: s.role, company: '' }] : [];
    fillRepeat(REPEAT.myJobs, myJobs.filter(j => j && typeof j === 'object'));
    fillRepeat(REPEAT.myOrgs, Array.isArray(s.orgs) ? s.orgs : []);
    for (const k of ['name', 'location', 'goal', 'bio', 'university', 'major', 'resume', 'draftModel', 'lightModel']) fs.elements[k].value = s[k] || '';
    fs.elements.student.checked = !!s.student;
    updateMyStudentFields();
    interests.set(s.interests);
    exState = { friendly: [...s.examples.friendly], professional: [...s.examples.professional], casual: [...s.examples.casual] };
    renderExamples();
    keyInput.value = s.apiKey || '';
    keyInput.type = 'password';
    $('#btn-key-show').setAttribute('aria-pressed', 'false');
    $('#btn-key-show').setAttribute('aria-label', 'Show key');
    $('#btn-key-show').replaceChildren(ico('eye'));
    keyRun++;
    keyUI();
    keyMessage();
    setResumeExpanded(false);
    updateResumeStatus();
    updateModelHints();
    dirty = false;
    setStatus('');
  }
  $('#btn-settings').addEventListener('click', () => {
    fillSettings();
    setView(narrow.matches ? 'list' : 'section');
    showSection(section);
    dlgSettings.showModal();
    navTabs.find(t => t.dataset.section === section).focus();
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

  // ----- resume: status line, expand, upload, clear -----
  const resumeText = fs.elements.resume;
  function sinceText(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    if (d.toDateString() === new Date().toDateString()) return 'today';
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  }
  function updateResumeStatus(msg) {
    const text = resumeText.value.trim();
    const words = text ? text.split(/\s+/).length : 0;
    const s = S.getSettings();
    const parts = msg ? [msg] : [words ? `${words.toLocaleString()} words` : 'No resume yet'];
    // "updated" describes what's saved, so it only shows once the text on screen has been saved
    if (!msg && words && s.resumeUpdatedAt && (s.resume || '').trim() === text) parts.push(`updated ${sinceText(s.resumeUpdatedAt)}`);
    if (text.length > RESUME_MAX) parts.push(`only the first ${RESUME_MAX.toLocaleString()} characters are used`);
    $('#resume-status').textContent = parts.join(' · ');
  }
  // Expand: the box grows to fit the whole resume (the pane scrolls instead of the box); Collapse goes back.
  function setResumeExpanded(on) {
    const btn = $('#btn-resume-expand');
    resumeText.classList.toggle('expanded', on);
    btn.setAttribute('aria-pressed', on);
    btn.replaceChildren(ico(on ? 'minimize' : 'maximize', { size: 14 }), h('span', {}, on ? 'Collapse' : 'Expand'));
    resumeText.style.height = '';
    if (on && !canFieldSize) resumeText.style.height = Math.max(320, resumeText.scrollHeight + 2) + 'px';
  }
  $('#btn-resume-expand').addEventListener('click', () => setResumeExpanded(!resumeText.classList.contains('expanded')));
  resumeText.addEventListener('input', () => {
    updateResumeStatus();
    if (resumeText.classList.contains('expanded') && !canFieldSize) { resumeText.style.height = 'auto'; resumeText.style.height = Math.max(320, resumeText.scrollHeight + 2) + 'px'; }
  });
  const setResume = text => { resumeText.value = text; resumeText.dispatchEvent(new Event('input', { bubbles: true })); };
  $('#btn-resume-upload').addEventListener('click', () => $('#resume-file').click());
  $('#btn-resume-clear').addEventListener('click', () => setResume(''));
  $('#resume-file').addEventListener('change', async e => {
    e.stopPropagation(); // picking a file isn't a settings change by itself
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
      setResume(text);
      updateResumeStatus(`Read ${file.name} · ${text.split(/\s+/).length.toLocaleString()} words`);
    } catch (err) {
      updateResumeStatus(`Couldn't read that file: ${err.message || err}`);
    }
  });

  // ---------- export / import ----------
  function exportJSON() {
    const blob = new Blob([S.exportJSON(people)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `myorbit-${S.todayISO()}.json` });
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
    if (pendingImport.me && !s.name) S.saveSettings({ ...s, ...pendingImport.me, apiKey: s.apiKey, draftModel: s.draftModel, lightModel: s.lightModel });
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
  document.querySelectorAll('dialog').forEach(d => new MutationObserver(syncScrollLock).observe(d, { attributes: true, attributeFilter: ['open'] }));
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
  themedSelect(fp.followUpPreset);
  themedSelect(fo.elements.how);
  themedSelect(fo.elements.followUpPreset);
  themedSelect(fs.elements.draftModel);
  themedSelect(fs.elements.lightModel);
  $('#draft-examples summary').append(ico('chevron-down', { cls: 'chev' }));
  themedSelect($('#filter'), { fit: true });
  themedSelect($('#sort'), { fit: true });
  // The ideas dialog is closed now, so fit can't measure the options; CSS gives this one its fixed width instead.
  themedSelect($('#draft-tone'), { fit: true }).classList.add('tone-btn');

  // ---------- Network / Potential tabs ----------
  // Each tab keeps its own sort and filter; choices that don't apply to a tab (Level, Building vs. Date met) are hidden.
  const tabSort = { network: 'due', potential: 'met' };
  const tabFilter = { network: 'all', potential: 'all' };
  const tabOptions = tab => {
    for (const o of [...$('#sort').options, ...$('#filter').options]) o.hidden = !!o.dataset.tab && o.dataset.tab !== tab;
  };
  function setTab(tab) {
    if (tab === view.tab) return;
    tabSort[view.tab] = view.sort;
    tabFilter[view.tab] = view.filter;
    view.tab = tab;
    tabOptions(tab);
    $('#sort').value = view.sort = tabSort[tab];
    $('#filter').value = view.filter = tabFilter[tab];
    render();
  }
  document.querySelectorAll('.tabs .tab').forEach(t => t.addEventListener('click', () => setTab(t.dataset.tab)));
  tabOptions(view.tab);

  // ---------- command menu (Ctrl+K / ⌘K) ----------
  // One place to find anyone and run any action from the keyboard. With nothing typed it shows the common actions
  // and who's overdue; typing filters people first (name, role, company, city, tags), then actions.
  const dlgCmd = $('#dlg-cmd'), cmdInput = $('#cmd-input'), cmdList = $('#cmd-list');
  const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
  let cmdItems = [], cmdActive = 0;
  const kbd = (...keys) => h('span', { class: 'keys' }, keys.map(k => h('kbd', {}, k)));
  $('#cmd-foot').append(
    h('span', {}, kbd('↑', '↓'), ' move'), h('span', {}, kbd('↵'), ' open'),
    h('span', { class: 'person-hint' }, kbd(MOD, '↵'), ' ideas & drafts'), h('span', { class: 'person-hint log-hint' }, kbd('Alt', '↵'), h('span', { id: 'cmd-log-label' }, ' log touchpoint')));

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
    const ppl = q
      ? people.map(p => ({ p, name: fold(fullName(p)) }))
          .filter(x => hit(fold([fullName(x.p), ...x.p.jobs.flatMap(j => [j.title, j.company]), x.p.location, x.p.metAt, ...x.p.tags].join(' '))))
          .sort((a, b) => (b.name.startsWith(q) - a.name.startsWith(q)) || a.name.localeCompare(b.name))
          .slice(0, 8).map(x => x.p)
      : people.filter(isOverdue).sort((a, b) => S.dueInfo(a).days - S.dueInfo(b).days).slice(0, 5);
    const personItem = p => {
      const late = isOverdue(p);
      const when = p.prospect ? (dueLabel(p) ? dueLabel(p) + (late ? ' (missed)' : '') : 'Potential connection') : S.dueInfo(p).label;
      return {
        icon: 'user', label: fullName(p), sub: subtitle(p) === '—' ? '' : subtitle(p), when, late, person: p,
        run: () => openPerson(p.id), alt: () => openLog(p.id), mod: () => openIdeas(p.id),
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
    $('#cmd-log-label').textContent = it?.person?.prospect ? ' log outreach' : ' log touchpoint';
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
