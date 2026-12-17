// Local storage, import/export, and touchpoint date math.
(function () {
  const PEOPLE_KEY = 'nt.people.v1';
  const SETTINGS_KEY = 'nt.settings.v1';
  const GOAL_RANK_KEY = 'nt.goalrank.v1';
  const DAY = 86400000;

  const DEFAULT_SETTINGS = {
    name: '', location: '', role: '', interests: '', goal: '', bio: '',
    jobs: [], // [{ title, company }], like a contact's Work rows (older settings used a single `role` string)
    student: false, university: '', major: '', orgs: [], // same student fields as a contact
    examples: { friendly: [], professional: [], casual: [] }, // default writing examples per tone, one string each
    resume: '', // plain text, extracted from an uploaded PDF/TXT or pasted
    resumeUpdatedAt: '', // ISO time the resume text last changed
    apiKey: '',
    draftModel: 'claude-sonnet-5-5', // ideas and drafts
    lightModel: 'claude-haiku-5-5', // everything else: goal ranking, business cards, finding real options
  };
  const TONES = ['friendly', 'professional', 'casual'];
  // Before per-example cards, each tone's examples were one string, with examples separated by "---" lines.
  const LEGACY_EXAMPLE_KEYS = { friendly: 'exFriendly', professional: 'exProfessional', casual: 'exCasual' };
  const splitExamples = text => (text || '').split(/^\s*---+\s*$/m).map(s => s.trim()).filter(Boolean);

  // Settings as stored, upgraded: older "---" example strings (from this browser or an imported backup) are split
  // into separate examples, so nothing is lost; a tone that already has examples keeps them.
  function normalizeSettings(raw) {
    const s = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
    const ex = s.examples && typeof s.examples === 'object' ? s.examples : {};
    s.examples = {};
    for (const tone of TONES) {
      const list = Array.isArray(ex[tone]) ? ex[tone].filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : [];
      s.examples[tone] = list.length ? list : splitExamples(s[LEGACY_EXAMPLE_KEYS[tone]]);
      delete s[LEGACY_EXAMPLE_KEYS[tone]];
    }
    delete s.model; // the old single model choice, replaced by draftModel and lightModel
    return s;
  }
  // A tone's examples as one text block for the prompts (same "---" separation the prompts have always used).
  const examplesText = (s, tone) => (normalizeSettings(s).examples[tone] || []).join('\n\n---\n\n');

  const LEVELS = {
    0: "Potential connection — just met or haven't met yet",
    1: 'Just met — they may not remember you',
    2: 'Acquaintance — a conversation or two',
    3: 'Contact — you know each other, occasional exchanges',
    4: 'Strong — regular contact, mutual trust',
    5: 'Close ally — mentor, champion, or close friend',
  };

  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  // ---------- dates (all local, YYYY-MM-DD) ----------
  function todayISO() { return toISO(new Date()); }
  function toISO(d) {
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  }
  function parseISO(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function daysBetween(a, b) { return Math.round((b - a) / DAY); }
  // Calendar days, not milliseconds, so a daylight-saving change can't land on the day before.
  function addDays(iso, n) {
    const d = parseISO(iso);
    return toISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
  }

  // Outreach to a potential connection lives in their touchpoint history, marked `outreach`.
  // Returns the number of attempts and the latest one (null if you haven't contacted them).
  function outreachOf(p) {
    const list = p.history.filter(x => x.outreach);
    return { count: list.length, last: list[list.length - 1] || null };
  }

  // When this person is next due, for both tabs ('' = no date):
  //   network: last touchpoint + frequency
  //   potential: last outreach + follow-up interval, or the Contact by date before any outreach
  function dueDateOf(p) {
    if (!p.prospect) return p.lastTouch ? addDays(p.lastTouch, p.frequencyDays) : '';
    const { last } = outreachOf(p);
    return last ? addDays(last.date, p.followUpDays) : p.contactBy;
  }

  function dueInfo(p) {
    const dueDate = dueDateOf(p);
    if (!dueDate) {
      return p.prospect
        ? { status: 'none', label: '', days: Infinity, dueDate: null } // no deadline set: never overdue
        : { status: 'overdue', label: 'Due now', days: -100000, dueDate: null };
    }
    const days = daysBetween(parseISO(todayISO()), parseISO(dueDate));
    let status, label;
    if (days < 0) { status = 'overdue'; label = `${-days}d overdue`; }
    else if (days === 0) { status = 'today'; label = 'Today'; }
    else if (days <= 7) { status = 'soon'; label = `in ${days}d`; }
    else { status = 'ok'; label = days > 60 ? `in ${Math.round(days / 30)}mo` : `in ${days}d`; }
    return { status, label, days, dueDate };
  }

  function sinceLabel(p) {
    if (!p.lastTouch) return 'never contacted';
    const d = daysBetween(parseISO(p.lastTouch), parseISO(todayISO()));
    if (d <= 0) return 'today';
    if (d < 60) return `${d} days ago`;
    return `about ${Math.round(d / 30)} months ago`;
  }

  // ---------- normalization (used for saves and imports) ----------
  const str = (v, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  // Accept messy input, store it clean (Postel's law): stray spaces, mailto:, "Name <email>", bare LinkedIn paths,
  // US numbers in any format. Anything that doesn't fit a known shape is kept as typed.
  const line = (v, max) => str(typeof v === 'string' ? v.replace(/\s+/g, ' ') : v, max);
  function cleanEmail(v) {
    let s = str(v, 200);
    const angle = s.match(/<([^<>]+@[^<>]+)>/);
    if (angle) s = angle[1];
    return s.replace(/^mailto:/i, '').replace(/\s+/g, '').toLowerCase();
  }
  function cleanPhone(v) {
    const s = line(v, 40);
    if (/[a-z]/i.test(s)) return s; // extensions like "x204", or a note: keep as typed
    const d = s.replace(/\D/g, '');
    const us = d.length === 10 && !s.startsWith('+') ? d : d.length === 11 && d[0] === '1' ? d.slice(1) : '';
    return us ? `(${us.slice(0, 3)}) ${us.slice(3, 6)}-${us.slice(6)}` : s;
  }
  function cleanLinkedIn(v) {
    let s = str(v, 300).replace(/\s+/g, '');
    if (!s) return '';
    if (/^(in|company|pub)\/[^/]/i.test(s)) s = 'linkedin.com/' + s;
    if (/^([a-z]{2,3}\.)?linkedin\.com\//i.test(s)) s = 'https://' + s;
    return s.replace(/^http:\/\//i, 'https://');
  }

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const firstName = line(raw.firstName, 100);
    if (!firstName) return null;
    let tags = raw.tags;
    if (typeof tags === 'string') tags = tags.split(/[,;]/);
    tags = Array.isArray(tags) ? [...new Set(tags.map(t => line(typeof t === 'string' ? t.replace(/^\s*#+/, '') : t, 40).toLowerCase()).filter(Boolean))] : [];
    // Potential connections (the Potential tab) are level 0 and have no touchpoint schedule yet.
    const prospect = raw.prospect === true;
    const level = prospect ? 0 : Math.min(5, Math.max(1, parseInt(raw.level, 10) || 3));
    const metDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.metDate || '') ? raw.metDate : '';
    const contactBy = /^\d{4}-\d{2}-\d{2}$/.test(raw.contactBy || '') ? raw.contactBy : '';
    const freq = Math.min(3650, Math.max(1, parseInt(raw.frequencyDays, 10) || 90));
    const followUpDays = Math.min(3650, Math.max(1, parseInt(raw.followUpDays, 10) || 7));
    const lastTouch = /^\d{4}-\d{2}-\d{2}$/.test(raw.lastTouch || '') ? raw.lastTouch : '';
    // Repeatable entries. Older data stored a single job/company; fold that into jobs[0].
    let jobs = Array.isArray(raw.jobs)
      ? raw.jobs.filter(Boolean).map(j => ({ title: str(j.title, 150), company: str(j.company, 150) }))
          .filter(j => j.title || j.company).slice(0, 3)
      : [];
    if (!jobs.length && (str(raw.job) || str(raw.company))) jobs = [{ title: str(raw.job, 150), company: str(raw.company, 150) }];
    const orgs = Array.isArray(raw.orgs)
      ? raw.orgs.filter(Boolean).map(o => ({ name: str(o.name, 150), role: str(o.role, 100) }))
          .filter(o => o.name).slice(0, 3)
      : [];
    // Touchpoints: { id, date, type, note, outreach? }. `outreach` marks messages sent before you connected. Older entries only had `note`, which held the type ("Touchpoint", an idea title).
    const history = Array.isArray(raw.history)
      ? raw.history
          .filter(h => h && /^\d{4}-\d{2}-\d{2}$/.test(h.date || ''))
          .map(h => ({
            id: str(h.id, 100) || uid(),
            date: h.date,
            type: str(h.type, 100) || str(h.note, 100) || 'Touchpoint',
            note: 'type' in h ? str(h.note, 2000) : '',
            ...(h.outreach === true ? { outreach: true } : {}),
          }))
          .sort((a, b) => a.date.localeCompare(b.date))
          .slice(-50)
      : [];
    const university = str(raw.university, 150);
    const major = str(raw.major, 150);
    // Older data has no `student` flag: treat anyone with student orgs as a student.
    const student = typeof raw.student === 'boolean' ? raw.student : !!(orgs.length || university || major);
    return {
      id: str(raw.id, 100) || uid(),
      firstName,
      lastName: line(raw.lastName, 100),
      jobs,
      student,
      university,
      major,
      orgs,
      location: line(raw.location, 150),
      email: cleanEmail(raw.email),
      phone: cleanPhone(raw.phone),
      linkedin: cleanLinkedIn(raw.linkedin),
      tags,
      prospect,
      metAt: str(raw.metAt, 200),   // where you met (potential connections)
      metDate,                       // the day you met, if you have
      contactBy,                     // optional: first reach out to them by this date
      followUpDays,                  // after an outreach, follow up this many days later
      ask: str(raw.ask, 1000),       // what you want from the connection
      level,
      relationship: line(raw.relationship, 80),
      mode: raw.mode === 'maintain' ? 'maintain' : 'build',
      lastTouch,
      frequencyDays: freq,
      interests: str(raw.interests, 500),
      notes: str(raw.notes, 4000),
      history,
      createdAt: str(raw.createdAt, 40) || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  // ---------- persistence ----------
  function loadPeople() {
    try {
      const arr = JSON.parse(localStorage.getItem(PEOPLE_KEY) || '[]');
      return Array.isArray(arr) ? arr.map(normalize).filter(Boolean) : [];
    } catch { return []; }
  }
  function savePeople(people) {
    localStorage.setItem(PEOPLE_KEY, JSON.stringify(people));
  }
  function getSettings() {
    try { return normalizeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); }
    catch { return normalizeSettings({}); }
  }
  // Throws if the browser refuses to store it (e.g. storage full), so callers can show an error and offer a retry.
  function saveSettings(s) {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeSettings(s)));
  }

  // Clears the old single `model` setting out of this browser's saved settings (it's ignored either way).
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (raw && typeof raw === 'object' && 'model' in raw) saveSettings(raw);
  } catch {}

  // ---------- goal ranking cache ----------
  // { goal, scores: { [personId]: { score, reason, sig } } }. `sig` is a hash of what was sent for that person,
  // so only new or edited people need ranking again. A different goal makes every score stale.
  function loadGoalRank() {
    try {
      const r = JSON.parse(localStorage.getItem(GOAL_RANK_KEY) || '{}');
      return { goal: typeof r.goal === 'string' ? r.goal : '', scores: r.scores && typeof r.scores === 'object' ? r.scores : {} };
    } catch { return { goal: '', scores: {} }; }
  }
  function saveGoalRank(r) { localStorage.setItem(GOAL_RANK_KEY, JSON.stringify(r)); }
  function hash(s) {
    let x = 5381;
    for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0;
    return (x >>> 0).toString(36);
  }

  // ---------- export / import ----------
  function exportJSON(people) {
    const { apiKey, draftModel, lightModel, ...me } = getSettings(); // never export the API key
    return JSON.stringify({
      app: 'networking-tracker', version: 1,
      exportedAt: new Date().toISOString(),
      me, people,
    }, null, 2);
  }

  // Accepts our export format or a bare array of people.
  function parseImport(text) {
    const data = JSON.parse(text.replace(/^\uFEFF/, '')); // tolerate a byte-order mark from some editors
    const list = Array.isArray(data) ? data : Array.isArray(data.people) ? data.people : null;
    if (!list) throw new Error('No "people" list found in that file.');
    const people = list.map(normalize).filter(Boolean);
    return { people, skipped: list.length - people.length, me: Array.isArray(data) ? null : data.me || null };
  }

  const jobLabel = (j, sep = ' at ') => [j.title, j.company].filter(Boolean).join(sep);
  const orgLabel = o => (o.role ? `${o.role}, ${o.name}` : `Member, ${o.name}`);
  // "Nuclear Engineering · UT Knoxville"; the student fields only count when the Student box is checked.
  const studyLabel = (p, sep = ' · ') => (p.student ? [p.major, p.university].filter(Boolean).join(sep) : '');
  const studentOrgs = p => (p.student ? p.orgs : []);

  window.NT = window.NT || {};
  NT.store = {
    LEVELS, uid, jobLabel, orgLabel, studyLabel, studentOrgs, todayISO, dueInfo, outreachOf, sinceLabel, normalize,
    loadPeople, savePeople, getSettings, saveSettings, normalizeSettings, examplesText, TONES, exportJSON, parseImport,
    loadGoalRank, saveGoalRank, hash,
  };
})();
