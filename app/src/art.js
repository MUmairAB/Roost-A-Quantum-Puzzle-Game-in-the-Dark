// Inline SVG, so the cave, bats and camera need no image files.
const paths = {
  flag: '<path d="M5 21V3m1 1h13l-3 4 3 4H6"/>',
  camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
  battery: '<rect x="2" y="6" width="17" height="12" rx="2"/><path d="M22 10v4M6 10v4m4-4v4m4-4v4"/>',
  heart: '<path d="M12 21S2 15 2 8a5 5 0 0 1 10-1 5 5 0 0 1 10 1c0 7-10 13-10 13z"/>',
  replay: '<path d="M4 10a8 8 0 1 1 1 8M4 3v7h7"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  bat: '<path d="m12 11-2-7-3 5L2 6l2 11 5-2 3 5 3-5 5 2 2-11-5 3-3-5z"/>',
  wake: '<path d="m12 10-2-6-3 5L2 6l2 9 5-2 3 5 3-5 5 2 2-9-5 3-3-5zM3 20l3-2m12 0 3 2"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
};

export function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name] ?? paths.bat}</svg>`;
}

export function batArt(awake = false) {
  return `<svg class="bat-art ${awake ? 'awake' : 'sleeping'}" viewBox="0 0 160 110" aria-hidden="true" focusable="false">
    <g class="bat-left-wing"><path d="M71 58C50 26 26 29 6 23c9 18 5 28 0 40 12-6 22-6 29 6 10-6 20-3 31 13" fill="#ab91bd" stroke="#775a8e" stroke-width="2.5"/><path d="M15 30c22 7 34 22 51 44M40 38c1 14 4 22 9 27" fill="none" stroke="#87669d" stroke-width="2"/></g>
    <g class="bat-right-wing"><path d="M89 58c21-32 45-29 65-35-9 18-5 28 0 40-12-6-22-6-29 6-10-6-20-3-31 13" fill="#ab91bd" stroke="#775a8e" stroke-width="2.5"/><path d="M145 30c-22 7-34 22-51 44m26-36c-1 14-4 22-9 27" fill="none" stroke="#87669d" stroke-width="2"/></g>
    <ellipse cx="80" cy="73" rx="25" ry="28" fill="#bba1cf" stroke="#775a8e" stroke-width="2.5"/>
    <path d="M58 57C42 19 50 7 58 9l17 33M86 42 107 9c9 16 5 34-5 49" fill="#bba1cf" stroke="#775a8e" stroke-width="2.5"/>
    <path d="m57 21 10 23-8 2zM101 24l-10 20 8 3z" fill="#e5b7c3"/>
    <ellipse cx="80" cy="62" rx="27" ry="23" fill="#c9b2d9" stroke="#775a8e" stroke-width="2.5"/>
    ${awake ? '<ellipse cx="69" cy="60" rx="3" ry="4" fill="#503e5d"/><ellipse cx="91" cy="60" rx="3" ry="4" fill="#503e5d"/><ellipse cx="80" cy="76" rx="4" ry="5" fill="#775a8e"/>' : '<path d="M63 60q6 7 12 0m10 0q6 7 12 0m-22 16q5 4 10 0" fill="none" stroke="#664977" stroke-width="2.5" stroke-linecap="round"/>'}
    <path d="m77 68 3 3 3-3" fill="#775a8e"/><ellipse cx="62" cy="69" rx="5" ry="2.5" fill="#deb0c3"/><ellipse cx="98" cy="69" rx="5" ry="2.5" fill="#deb0c3"/>
  </svg>`;
}

export function heroArt() {
  return `<svg class="cave-scene" viewBox="0 0 380 230" aria-hidden="true" focusable="false">
    <path d="M5 218 19 124 47 54 72 68 104 15 134 43 157 23 204 46 236 23 266 59 303 42 339 98 370 219z" fill="#e6dfd0"/>
    <path d="m20 211 22-62 27-12-9-49 33 20 17-61 20 29 16-39 13 61 33-33 30 21 35-24 18 55 32-19 39 52 15 68z" fill="#f1ecdf"/>
    <path d="M75 215c-5-92 20-138 107-136 88 2 129 48 126 136" fill="#e2eae0"/>
    <path d="m3 219 49-23 28 15 29-21 56 15 40-24 33 19 65-8 33 25 40 1" fill="#d9d3c3"/>
    <path d="m38 182 9-73m-9 28-18-20m26 13 20-19m-27 47-16-14m20 5 26-4" fill="none" stroke="#9ba382" stroke-width="4" stroke-linecap="round"/>
    <g fill="#aab592"><ellipse cx="20" cy="112" rx="7" ry="14" transform="rotate(-30 20 112)"/><ellipse cx="65" cy="108" rx="7" ry="14" transform="rotate(35 65 108)"/><ellipse cx="25" cy="143" rx="6" ry="11" transform="rotate(-45 25 143)"/><ellipse cx="65" cy="147" rx="6" ry="11" transform="rotate(65 65 147)"/></g>
    <path d="m78 216 23-80 26 80m-26-80v75" fill="none" stroke="#8e8974" stroke-width="5" stroke-linecap="round"/>
    <rect x="66" y="107" width="70" height="43" rx="9" fill="#658b7d" stroke="#315e50" stroke-width="3"/>
    <path d="m75 107 5-10h25l6 10" fill="#91b1a0" stroke="#315e50" stroke-width="3"/><circle cx="109" cy="128" r="17" fill="#efe1bb" stroke="#315e50" stroke-width="3"/><circle cx="109" cy="128" r="10" fill="#315e50"/><circle cx="106" cy="124" r="3" fill="#bed9cf"/><rect x="75" y="117" width="10" height="7" rx="2" fill="#efe1bb"/>
    <path d="m296 204 3-59m-1 26-18-10m19-7 15-13m-16 45 20-9" fill="none" stroke="#9ba382" stroke-width="3"/><g fill="#acb797"><ellipse cx="282" cy="161" rx="10" ry="5" transform="rotate(28 282 161)"/><ellipse cx="313" cy="143" rx="5" ry="10" transform="rotate(40 313 143)"/><ellipse cx="315" cy="177" rx="11" ry="5" transform="rotate(-24 315 177)"/></g>
  </svg><div class="hero-bat">${batArt()}</div><span class="sleep-note" aria-hidden="true">z<span>z</span></span>`;
}
