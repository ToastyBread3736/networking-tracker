// One icon set for the whole app: outline icons on a 24-unit grid with one stroke weight (Lucide-style paths,
// drawn by hand, no dependency). NT.icon('check') returns an <svg> that takes the text color and is hidden from
// screen readers, so the button around it needs its own aria-label.
(function () {
  const P = {
    check: ['M20 6 9 17l-5-5'],
    pencil: ['M21.17 6.81a2.82 2.82 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z', 'm15 5 4 4'],
    lightbulb: ['M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5', 'M9 18h6', 'M10 22h4'],
    'arrow-right': ['M5 12h14', 'm12 5 7 7-7 7'],
    'arrow-up-right': ['M7 17 17 7', 'M7 7h10v10'],
    x: ['M18 6 6 18', 'm6 6 12 12'],
    plus: ['M12 5v14', 'M5 12h14'],
    search: ['m21 21-4.3-4.3', { circle: [11, 11, 8] }],
    'chevron-down': ['m6 9 6 6 6-6'],
    'chevron-left': ['m15 18-6-6 6-6'],
    'chevron-right': ['m9 18 6-6-6-6'],
    calendar: ['M8 2v4', 'M16 2v4', 'M3 10h18', { rect: [3, 4, 18, 18, 2] }],
    info: ['M12 16v-4', 'M12 8h.01', { circle: [12, 12, 10] }],
    more: [{ circle: [5, 12, 1] }, { circle: [12, 12, 1] }, { circle: [19, 12, 1] }],
    settings: [
      'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
      { circle: [12, 12, 3] },
    ],
    camera: ['M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z', { circle: [12, 13, 3] }],
    'file-text': ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M16 13H8', 'M16 17H8', 'M10 9H8'],
    upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'],
    download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
    user: ['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', { circle: [12, 7, 4] }],
    'corner-down-left': ['M20 4v7a4 4 0 0 1-4 4H4', 'm9 10-5 5 5 5'],
    key: ['M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z', { circle: [16.5, 7.5, 0.5] }],
    eye: ['M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0', { circle: [12, 12, 3] }],
    'eye-off': ['M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49', 'M14.084 14.158a3 3 0 0 1-4.242-4.242', 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143', 'm2 2 20 20'],
    message: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
    maximize: ['M15 3h6v6', 'M9 21H3v-6', 'm21 3-7 7', 'm3 21 7-7'],
    minimize: ['m14 10 7-7', 'M20 10h-6V4', 'm3 21 7-7', 'M4 14h6v6'],
  };

  const NS = 'http://www.w3.org/2000/svg';
  function icon(name, { size = 16, cls = '' } = {}) {
    const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({
      viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
      'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false',
    })) svg.setAttribute(k, v);
    svg.setAttribute('class', ('icon ' + cls).trim());
    for (const part of P[name] || []) {
      let el;
      if (typeof part === 'string') { el = document.createElementNS(NS, 'path'); el.setAttribute('d', part); }
      else if (part.circle) {
        el = document.createElementNS(NS, 'circle');
        const [cx, cy, r] = part.circle;
        el.setAttribute('cx', cx); el.setAttribute('cy', cy); el.setAttribute('r', r);
      } else if (part.rect) {
        el = document.createElementNS(NS, 'rect');
        const [x, y, w, hgt, rx] = part.rect;
        el.setAttribute('x', x); el.setAttribute('y', y); el.setAttribute('width', w); el.setAttribute('height', hgt); el.setAttribute('rx', rx);
      }
      svg.append(el);
    }
    return svg;
  }

  // Static markup can ask for an icon with <i data-icon="name"></i>; it's swapped for the SVG on load.
  function hydrate(root = document) {
    root.querySelectorAll('i[data-icon]').forEach(i => i.replaceWith(icon(i.dataset.icon, { size: Number(i.dataset.size) || 16, cls: i.className })));
  }

  window.NT = window.NT || {};
  NT.icon = icon;
  NT.icons = { hydrate, names: Object.keys(P) };
})();
