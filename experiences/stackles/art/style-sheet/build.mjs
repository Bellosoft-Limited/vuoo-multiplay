// Builds the Stackles style sheet SVGs and preview page from one geometry source.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2];
mkdirSync(OUT, { recursive: true });

const INK = '#3E434A', SNOW = '#FFFFFF', CLOUD = '#F5F6F8', FOG = '#E3E6EA', STONE = '#AEB3BA', SLATE = '#6E747C';

const mix = (a, b, t) => {
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase();
};

const PLAYERS = [
  { n: 1, name: 'cherry', face: '#EE3F55', shade: '#C42B40', acc: 'bowtie' },
  { n: 2, name: 'tangerine', face: '#FF7A14', shade: '#D45F00', acc: 'crayon' },
  { n: 3, name: 'sun', face: '#FFCB1F', shade: '#D9A300', acc: 'scarf' },
  { n: 4, name: 'lime', face: '#72B81A', shade: '#56910C', acc: 'bandage' },
  { n: 5, name: 'lagoon', face: '#0FA595', shade: '#0A7F73', acc: 'backpack' },
  { n: 6, name: 'sky', face: '#3AAEF8', shade: '#1E88D0', acc: 'clip' },
  { n: 7, name: 'grape', face: '#8253E6', shade: '#6338C2', acc: 'blush' },
  { n: 8, name: 'bubblegum', face: '#FF94CC', shade: '#E06BA9', acc: 'heart' },
];
const vars = p => `--face:${p.face};--shade:${p.shade};--glow:${mix(p.face, SNOW, 0.5)};--belly:${mix(p.face, SNOW, 0.7)};--ink:${INK};--feet:${p.shade}`;
const GHOST_VARS = `--face:#D9DCE1;--shade:#D9DCE1;--glow:${CLOUD};--belly:${CLOUD};--ink:${SLATE};--feet:${STONE}`;

// Shared class rules: every colour slot is a custom property so colour can be swapped without touching geometry.
const CLASS_CSS = `.s-face{fill:var(--face)}.s-shade{fill:var(--shade)}.s-glow{fill:var(--glow)}.s-belly{fill:var(--belly)}.s-feet{fill:var(--feet)}.s-ink{fill:var(--ink)}.s-white{fill:#FFFFFF}.s-num{fill:var(--ink);font-family:Nunito,system-ui,sans-serif;font-weight:800;font-size:27px}`;

// ---------------------------------------------------------------- character geometry (viewBox 0 0 120 136)
// Body is a near-square toy block (96 wide, 90 tall) so it reads as a block, not a bird.
// Base shape budget (14): feet x2, shadow, bump, bump highlight, body, belly, eye whites x2, pupils x2,
// glints x2, mouth. The single light highlight lives on the bump. The numeral is a glyph on top of the budget.
const feet = `<g id="feet"><rect class="s-feet" x="28" y="120" width="24" height="12" rx="6"/><rect class="s-feet" x="68" y="120" width="24" height="12" rx="6"/></g>`;
const shadow = `<rect id="shadow" class="s-shade" x="12" y="28" width="96" height="90" rx="28"/>`;
// Bump: circle r 5.6 whose cap rises 4 units above the body top: chord ~10.6 units = ~11% of the body width.
const bump = `<circle id="bump" class="s-face" cx="60" cy="23.6" r="5.6"/>`;
const body = `<rect id="body" class="s-face" x="12" y="22" width="96" height="90" rx="28"/>`;
const highlight = `<rect id="highlight" class="s-glow" x="56.6" y="19.7" width="4.8" height="1.9" rx="0.95"/>`;
const belly = `<rect id="belly" class="s-belly" x="36" y="79" width="48" height="29" rx="12"/>`;
const number = n => `<text id="number" class="s-num" x="60" y="103" text-anchor="middle">${n}</text>`;

const spiral = (cx, cy) => {
  const pts = [];
  for (let t = 0; t <= Math.PI * 3.4; t += 0.2) {
    const r = 1 + t * 0.95;
    pts.push(`${(cx + r * Math.cos(t)).toFixed(1)} ${(cy + r * Math.sin(t)).toFixed(1)}`);
  }
  return `M${pts.join(' L')}`;
};

const FACES = {
  normal: `<g id="eyes"><circle class="s-white" cx="44" cy="48" r="13.5"/><circle class="s-white" cx="76" cy="48" r="13.5"/><circle class="s-ink" cx="46" cy="50" r="6.8"/><circle class="s-ink" cx="78" cy="50" r="6.8"/><circle class="s-white" cx="43.5" cy="47.2" r="2.4"/><circle class="s-white" cx="75.5" cy="47.2" r="2.4"/></g><path id="mouth" class="s-ink" d="M54 64h12a6 6 0 0 1-12 0z"/>`,
  effort: `<g id="eyes"><path class="s-ink" d="M35 41L52 48L35 55Z" stroke="var(--ink)" stroke-width="5" stroke-linejoin="round"/><path class="s-ink" d="M85 41L68 48L85 55Z" stroke="var(--ink)" stroke-width="5" stroke-linejoin="round"/></g><rect id="mouth" class="s-ink" x="49" y="64" width="22" height="6" rx="3"/>`,
  scared: `<g id="eyes"><circle class="s-white" cx="44" cy="47" r="15"/><circle class="s-white" cx="76" cy="47" r="15"/><circle class="s-ink" cx="44" cy="48" r="3.6"/><circle class="s-ink" cx="76" cy="48" r="3.6"/><circle class="s-white" cx="43" cy="47" r="1.1"/><circle class="s-white" cx="75" cy="47" r="1.1"/></g><circle id="mouth" class="s-ink" cx="60" cy="69" r="4.5"/>`,
  joy: `<g id="eyes"><circle class="s-ink" cx="44" cy="52" r="10"/><circle class="s-ink" cx="76" cy="52" r="10"/><circle class="s-face" cx="44" cy="57.5" r="10"/><circle class="s-face" cx="76" cy="57.5" r="10"/></g><path id="mouth" class="s-ink" d="M50 62h20a10 10 0 0 1-20 0z"/>`,
  dizzy: `<g id="eyes"><circle class="s-white" cx="44" cy="48" r="13.5"/><circle class="s-white" cx="76" cy="48" r="13.5"/><path d="${spiral(44, 48)}" fill="none" stroke="var(--ink)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="${spiral(76, 48)}" fill="none" stroke="var(--ink)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></g><rect id="mouth" class="s-ink" x="53" y="65" width="14" height="5" rx="2.5" transform="rotate(-12 60 67.5)"/>`,
};

// Accessories: at most 3 shapes each; `back` sits behind the body, `front` on top.
// Never on top of the body, never over eyes, number or bump, never at the upper corners where an ear would be
// (the clip sits on the corner face, fully inside the silhouette).
const RND = 'stroke-linejoin="round"';
const ACCESSORIES = {
  bowtie: { front: c => `<g id="accessory"><path d="M60 76L48.5 71L48.5 81Z" fill="${c('#FFC83A')}" stroke="${c('#FFC83A')}" stroke-width="3" ${RND}/><path d="M60 76L71.5 71L71.5 81Z" fill="${c('#FFC83A')}" stroke="${c('#FFC83A')}" stroke-width="3" ${RND}/><circle cx="60" cy="76" r="3.6" fill="${c('#E0A200')}"/></g>` },
  crayon: { back: c => `<g id="accessory"><rect x="86" y="55" width="29" height="10" rx="5" fill="${c('#3559C7')}"/><path d="M113 56L119 60L113 64Z" fill="${c('#24419E')}" stroke="${c('#24419E')}" stroke-width="2" ${RND}/></g>` },
  scarf: { front: c => `<g id="accessory"><rect x="9" y="71" width="102" height="6.5" rx="3.25" fill="${c('#C42B40')}"/><rect x="98" y="73" width="10" height="23" rx="5" fill="${c('#C42B40')}" transform="rotate(-22 103 75)"/><circle cx="104" cy="75" r="5" fill="${c('#A52236')}"/></g>` },
  bandage: { front: c => `<g id="accessory" transform="rotate(-30 90 70)"><rect x="80" y="66" width="20" height="8" rx="4" fill="${c('#FFFFFF')}"/><rect x="87" y="67.5" width="6" height="5" rx="1.5" fill="${c(STONE)}"/></g>` },
  backpack: { back: c => `<g id="accessory"><rect x="1" y="58" width="18" height="34" rx="6" fill="${c('#8B5E34')}"/><rect x="1" y="58" width="18" height="11" rx="5" fill="${c('#6A4524')}"/></g>`,
    front: c => `<rect id="accessory-strap" x="11" y="56" width="5" height="38" rx="2.5" fill="${c('#6A4524')}"/>` },
  clip: { front: c => `<g id="accessory" transform="rotate(-45 26 36)"><rect x="16" y="32" width="20" height="8" rx="4" fill="${c(INK)}"/><circle cx="20.5" cy="36" r="2.2" fill="${c('#FFFFFF')}"/></g>` },
  blush: { front: c => `<g id="accessory"><circle cx="28" cy="68" r="6.5" fill="${c('#FFB8DD')}"/><circle cx="92" cy="68" r="6.5" fill="${c('#FFB8DD')}"/></g>` },
  heart: { front: c => `<g id="accessory"><circle cx="100" cy="85" r="5.2" fill="${c('#C42B40')}"/><circle cx="108.4" cy="85" r="5.2" fill="${c('#C42B40')}"/><path d="M96 88.5L112.4 88.5L104.2 97Z" fill="${c('#C42B40')}" stroke="${c('#C42B40')}" stroke-width="3" ${RND}/></g>` },
};

function stackleInner({ n, acc, face = 'normal', ghost = false }) {
  const c = ghost ? () => STONE : x => x;
  const a = acc ? ACCESSORIES[acc] : {};
  return [
    a.back ? a.back(c) : '',
    feet,
    ghost ? '' : shadow,
    bump, body,
    ghost ? '' : highlight,
    belly,
    n != null ? number(n) : '',
    FACES[face],
    a.front ? a.front(c) : '',
  ].join('');
}

function stackleSvg(p, { face = 'normal', ghost = false, standalone = false, cls = 'stackle', extra = '', withAcc = true } = {}) {
  const style = ghost ? GHOST_VARS : vars(p);
  const head = standalone ? `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Stackle ${p.n} (${p.name}). Colour slots are CSS custom properties on the root; ids name the swappable parts. -->\n` : '';
  const css = standalone ? `<style>${CLASS_CSS}</style>` : '';
  return `${head}<svg xmlns="http://www.w3.org/2000/svg" class="${cls}" viewBox="0 0 120 136" style="${style}" ${extra}>${css}${stackleInner({ n: p.n, acc: withAcc ? p.acc : null, face, ghost })}</svg>`;
}

// ---------------------------------------------------------------- files
const write = (f, s) => writeFileSync(join(OUT, f), s.replace(/></g, '>\n<') + '\n');

write('stackle.svg', stackleSvg(PLAYERS[0], { standalone: true, withAcc: false }));
for (const p of PLAYERS) write(`stackle-${p.n}-${p.name}.svg`, stackleSvg(p, { standalone: true }));

// Expressions sheet (player 6): five faces, ghost and fly-back.
const SKY = PLAYERS[5];
const cell = (x, inner, style) => `<svg x="${x}" y="10" width="120" height="136" viewBox="0 0 120 136" style="${style}">${inner}</svg>`;
const flyBack = `<g id="fly-back"><rect x="2" y="96" width="26" height="8" rx="4" fill="${FOG}"/><rect x="10" y="112" width="18" height="8" rx="4" fill="${FOG}"/><circle cx="14" cy="76" r="4" class="s-face"/><circle cx="24" cy="64" r="6" class="s-face"/>` +
  `<g transform="translate(66 74) rotate(18) scale(0.82 1.16) translate(-60 -74)">${stackleInner({ n: SKY.n, acc: SKY.acc, face: 'dizzy' })}</g></g>`;
const exprNames = ['normal', 'effort', 'scared', 'joy', 'dizzy'];
const expressions = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Stackle expressions on player 6: normal, effort, scared, joy, dizzy, then ghost and fly-back. Each face swaps only #eyes and #mouth. -->\n` +
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 156"><style>${CLASS_CSS}</style>` +
  exprNames.map((f, i) => cell(i * 140, `<g id="expr-${f}">${stackleInner({ n: 6, acc: SKY.acc, face: f })}</g>`, vars(SKY))).join('') +
  cell(700, `<g id="state-ghost">${stackleInner({ n: 6, acc: SKY.acc, ghost: true })}</g>`, GHOST_VARS) +
  cell(840, flyBack, vars(SKY)) + `</svg>`;
write('expressions.svg', expressions);

// Terrain (Playroom): blue block tile, sage thin platform, corner piece. 64 px grid.
const PR = { cream: '#F4EBDA', blue: '#9DB9D8', blueTop: '#C3D6EB', blueShade: '#7E9CBF', sage: '#AFC49F', sageTop: '#CCDBC0', sageShade: '#8FA67F' };
const block = (x, y, { left = true, right = true, studs = true } = {}) => {
  // Rounded only on the open sides; square rects patch the joined sides.
  const patchL = left ? '' : `<rect x="${x}" y="${y + 6}" width="20" height="58" fill="${PR.blueShade}"/><rect x="${x}" y="${y}" width="20" height="58" fill="${PR.blue}"/><rect x="${x}" y="${y + 4}" width="20" height="14" fill="${PR.blueTop}"/>`;
  const patchR = right ? '' : `<rect x="${x + 44}" y="${y + 6}" width="20" height="58" fill="${PR.blueShade}"/><rect x="${x + 44}" y="${y}" width="20" height="58" fill="${PR.blue}"/><rect x="${x + 44}" y="${y + 4}" width="20" height="14" fill="${PR.blueTop}"/>`;
  const st = studs ? `<circle cx="${x + 20}" cy="${y + 1.6}" r="5.2" fill="${PR.blueTop}"/><circle cx="${x + 44}" cy="${y + 1.6}" r="5.2" fill="${PR.blueTop}"/>` : '';
  return `${st}<rect x="${x}" y="${y + 6}" width="64" height="58" rx="10" fill="${PR.blueShade}"/><rect x="${x}" y="${y}" width="64" height="58" rx="10" fill="${PR.blue}"/><rect x="${x + 4}" y="${y + 4}" width="56" height="14" rx="7" fill="${PR.blueTop}"/>${patchL}${patchR}`;
};
const grid = (w, h) => {
  let s = `<g id="grid-guide" fill="${FOG}">`;
  for (let x = 0; x <= w; x += 64) s += `<rect x="${x}" y="0" width="1" height="${h}"/>`;
  for (let y = 0; y <= h; y += 64) s += `<rect x="0" y="${y}" width="${w}" height="1"/>`;
  return s + '</g>';
};
const terrain = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Playroom terrain on a 64 px grid: single block, a three-block run with corners, a thin platform. Grid group is a guide only. -->\n` +
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256">` +
  `<rect id="floor" x="0" y="0" width="512" height="256" fill="${PR.cream}"/>${grid(512, 256)}` +
  `<g id="block-single">${block(32 + 0, 128)}</g>` +
  `<g id="block-run-corners">${block(160, 128, { right: false })}${block(224, 128, { left: false, right: false, studs: false })}${block(288, 128, { left: false })}</g>` +
  `<g id="thin-platform"><rect x="384" y="70" width="128" height="20" rx="10" fill="${PR.sageShade}"/><rect x="384" y="64" width="128" height="20" rx="10" fill="${PR.sage}"/><rect x="390" y="67" width="116" height="6" rx="3" fill="${PR.sageTop}"/></g>` +
  `</svg>`;
write('terrain-block.svg', terrain);

// Chunky buttons: primary (Indigo) and secondary (Snow, 2 px Fog border), normal and pressed. Icon only, no words.
const jumpIcon = (cx, cy, fill) => `<path d="M${cx} ${cy - 12}L${cx + 13} ${cy + 6}L${cx - 13} ${cy + 6}Z" fill="${fill}" stroke="${fill}" stroke-width="6" stroke-linejoin="round"/>`;
const btn = (x, y, kind, pressed) => {
  const face = kind === 'primary' ? '#4F5BE8' : SNOW, tab = kind === 'primary' ? '#3A44B9' : FOG, icon = kind === 'primary' ? SNOW : INK;
  const dy = pressed ? 4 : 0;
  const border = kind === 'secondary' ? `<rect x="${x}" y="${y + dy}" width="160" height="72" rx="16" fill="${FOG}"/><rect x="${x + 2}" y="${y + dy + 2}" width="156" height="68" rx="14" fill="${face}"/>` : `<rect x="${x}" y="${y + dy}" width="160" height="72" rx="16" fill="${face}"/>`;
  return `<g id="button-${kind}-${pressed ? 'pressed' : 'normal'}">${pressed ? '' : `<rect x="${x}" y="${y + 4}" width="160" height="72" rx="16" fill="${tab}"/>`}${border}${jumpIcon(x + 80, y + dy + 36, icon)}</g>`;
};
const buttons = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Chunky buttons: a flat 4 px bottom tab, no diffuse shadow; pressed sinks 4 px onto the tab. Labels come from code (t()), icons only here. -->\n` +
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">${btn(20, 20, 'primary', false)}${btn(220, 20, 'primary', true)}${btn(20, 110, 'secondary', false)}${btn(220, 110, 'secondary', true)}</svg>`;
write('button.svg', buttons);

// Props: golden star, gate closed and open, numbered crate.
const starPath = (cx, cy, R, r) => {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r : R;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)} ${(cy + rr * Math.sin(a)).toFixed(1)}`);
  }
  return `M${pts.join(' L')}Z`;
};
const star = (cx, cy, s = 1) => `<path d="${starPath(cx, cy + 5 * s, 30 * s, 15 * s)}" fill="#D98F00" stroke="#D98F00" stroke-width="${9 * s}" stroke-linejoin="round"/>` +
  `<path d="${starPath(cx, cy, 30 * s, 15 * s)}" fill="#FFB800" stroke="#FFB800" stroke-width="${9 * s}" stroke-linejoin="round"/>` +
  `<rect x="${cx - 13 * s}" y="${cy - 10 * s}" width="${9 * s}" height="${5 * s}" rx="${2.5 * s}" fill="#FFE07A" transform="rotate(-35 ${cx - 8.5 * s} ${cy - 7.5 * s})"/>`;
const gate = (x, open) => {
  const pillar = px => `<rect x="${px}" y="58" width="28" height="134" rx="10" fill="${PR.sageShade}"/><rect x="${px}" y="52" width="28" height="134" rx="10" fill="${PR.sage}"/><rect x="${px + 4}" y="56" width="20" height="10" rx="5" fill="${PR.sageTop}"/>`;
  const door = open
    ? `<rect x="${x + 28}" y="84" width="84" height="102" fill="#FFF3C9"/><rect x="${x + 28}" y="84" width="84" height="12" fill="#C3AFA0"/>`
    : `<rect x="${x + 28}" y="84" width="84" height="102" fill="#B8A595"/><rect x="${x + 34}" y="90" width="72" height="90" rx="8" fill="#C9B8A8"/><circle cx="${x + 70}" cy="132" r="16" fill="#8C7A6B"/><path d="${starPath(x + 70, 132, 10, 5)}" fill="#6E5E51" stroke="#6E5E51" stroke-width="3" stroke-linejoin="round"/>`;
  const lintel = `<rect x="${x - 6}" y="46" width="152" height="40" rx="12" fill="${PR.blueShade}"/><rect x="${x - 6}" y="40" width="152" height="40" rx="12" fill="${PR.blue}"/><rect x="${x}" y="44" width="140" height="12" rx="6" fill="${PR.blueTop}"/>`;
  const lit = open ? star(x + 70, 64, 0.36) : `<circle cx="${x + 70}" cy="66" r="9" fill="${PR.blueShade}"/>`;
  return `<g id="gate-${open ? 'open' : 'closed'}">${door}${pillar(x)}${pillar(x + 112)}${lintel}${lit}</g>`;
};
const crate = (x, y, w) => `<g id="crate-weight-${w}"><rect x="${x}" y="${y + 6}" width="96" height="90" rx="12" fill="#A87A4E"/><rect x="${x}" y="${y}" width="96" height="90" rx="12" fill="#C99A6B"/><rect x="${x + 6}" y="${y + 6}" width="84" height="12" rx="6" fill="#DDB68C"/>` +
  `<circle cx="${x + 48}" cy="${y + 52}" r="25" fill="${CLOUD}"/><text x="${x + 48}" y="${y + 64}" text-anchor="middle" fill="${INK}" style="font-family:Nunito,system-ui,sans-serif;font-weight:800;font-size:34px">${w}</text></g>`;
const props = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Props: golden star (rounded points), block gate closed and open, crate showing its weight in players. -->\n` +
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 210"><g id="star">${star(60, 110)}</g>${gate(140, false)}${gate(330, true)}${crate(520, 100, 3)}</svg>`;
write('props.svg', props);

// ---------------------------------------------------------------- preview page
const strip = (size, opts = {}) => `<div class="row">${PLAYERS.map(p => `<figure>${stackleSvg(p, { extra: `width="${size}" height="${Math.round(size * 136 / 120)}"`, ...opts })}</figure>`).join('')}</div>`;
const inline = s => s.replace(/<\?xml[^>]*>\n/, '').replace(/<!--[\s\S]*?-->\n/, '');
const stackEl = i => stackleSvg(PLAYERS[[0, 2, 4, 6][i]], { cls: 'stackle stack-item' });

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stackles style sheet</title>
<style>
:root{--snow:${SNOW};--cloud:${CLOUD};--fog:${FOG};--stone:${STONE};--slate:${SLATE};--inkc:${INK}}
*{box-sizing:border-box}
body{margin:0;background:var(--cloud);color:var(--inkc);font-family:Nunito,system-ui,sans-serif;font-weight:700}
main{max-width:1200px;margin:0 auto;padding:24px 16px 64px}
h1{font-weight:800;font-size:32px;margin:0 0 4px}
h2{font-weight:800;font-size:20px;margin:0 0 12px}
p.note{margin:0 0 12px;color:var(--slate);font-size:14px}
section{background:var(--snow);border-radius:16px;padding:20px;margin-top:20px}
.row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}
figure{margin:0}
.label{font-size:12px;color:var(--slate);margin:8px 0 4px}
.gray{filter:grayscale(1)}
.deut{filter:url(#cb-deut)}
.prot{filter:url(#cb-prot)}
.wide svg{width:100%;height:auto;display:block}
${CLASS_CSS}
/* motion demo */
.stage{position:relative;height:300px;border-radius:12px;background:#F4EBDA;overflow:hidden;flex:1 1 260px;min-width:240px}
.stage .ground{position:absolute;left:0;right:0;bottom:0;height:24px;background:#9DB9D8}
.actor{position:absolute;bottom:24px;width:96px;height:109px;left:calc(50% - 48px)}
.actor svg{width:100%;height:100%;display:block;overflow:visible}
.breathe{transform-origin:50% 100%;animation:breathe 2.8s ease-in-out infinite}
.blink #eyes{transform-box:fill-box;transform-origin:50% 50%;animation:blink 4.2s infinite}
@keyframes breathe{0%,100%{transform:scale(1,1)}50%{transform:scale(.985,1.03)}}
@keyframes blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
.lander{transform-origin:50% 100%;will-change:transform}
.stack-item{position:absolute;left:calc(50% - 32px);width:64px;height:73px;transform-origin:50% 100%;will-change:transform,bottom}
@media (prefers-reduced-motion: reduce){
  .breathe,.blink #eyes{animation:none}
}
</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true">
  <!-- Machado et al. 2009, severity 1.0, applied in linear RGB -->
  <filter id="cb-deut" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix" values="0.367322 0.860646 -0.227968 0 0  0.280085 0.672501 0.047413 0 0  -0.011820 0.042940 0.968881 0 0  0 0 0 1 0"/></filter>
  <filter id="cb-prot" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix" values="0.152286 1.052583 -0.204868 0 0  0.114503 0.786281 0.099216 0 0  -0.003882 -0.048116 1.051998 0 0  0 0 0 1 0"/></filter>
</svg>
<main>
<h1>Stackles style sheet</h1>
<p class="note">Flat colour, no outlines, no gradients, one flat shadow layer plus one light highlight. Numbers and accessories always accompany colour.</p>

<section>
<h2>Players at 48 px (squint test)</h2>
${strip(48)}
<div class="label">32 px</div>
${strip(32)}
</section>

<section>
<h2>Players at 160 px</h2>
${strip(160)}
</section>

<section>
<h2>Expressions and states</h2>
<p class="note">Normal, effort, scared, joy, dizzy, ghost, fly-back. Only eyes and mouth change.</p>
<div class="wide">${inline(expressions)}</div>
</section>

<section>
<h2>Greyscale</h2>
<div class="gray">${strip(48)}${strip(96)}</div>
</section>

<section>
<h2>Colour-blind simulation</h2>
<div class="label">Deuteranopia</div>
<div class="deut">${strip(64)}</div>
<div class="label">Protanopia</div>
<div class="prot">${strip(64)}</div>
</section>

<section>
<h2>Motion</h2>
<p class="note">Idle breathing and blink, gravity-driven fall (the game's own gravity), landing squash and spring bounce, stack of four where the bottom squashes with the load above. Reduced motion shows the rest states.</p>
<div class="row">
  <div class="stage"><div class="ground"></div><div class="actor breathe blink">${stackleSvg(PLAYERS[5])}</div></div>
  <div class="stage"><div class="ground"></div><div class="actor lander">${stackleSvg(PLAYERS[1])}</div></div>
  <div class="stage" id="stack"><div class="ground"></div>${[0, 1, 2, 3].map(stackEl).join('')}</div>
</div>
</section>

<section>
<h2>Playroom terrain (64 px grid)</h2>
<div class="wide">${inline(terrain)}</div>
</section>

<section>
<h2>Chunky buttons</h2>
<div class="wide" style="max-width:420px">${inline(buttons)}</div>
</section>

<section>
<h2>Props</h2>
<div class="wide">${inline(props)}</div>
</section>
</main>
<script>
(function () {
  // Motion is driven by real physics, the same numbers as the game: gravity 60 tiles/s^2 at 64 px per tile.
  // Squash and stretch come from an underdamped spring that is kicked by the impact speed.
  var G = 60 * 64;
  var K = 700, C = 18; // spring stiffness and damping (zeta about 0.34: bouncy)
  var KICK = 0.0055;   // spring velocity added per px/s of impact speed
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var lander = document.querySelector('.lander');
  var items = Array.prototype.slice.call(document.querySelectorAll('#stack .stack-item'));
  var GROUND = 24, H = 73, STEP = (132 - 22) / 136;

  function spring(s, target, dt) {
    s.v += (-K * (s.x - target) - C * s.v) * dt;
    s.x += s.v * dt;
  }

  // Lander: falls from above, squashes on impact, hops with decreasing height, settles, repeats.
  var drop = { y: 190, vy: 0, sq: { x: 1, v: 0 }, wait: 0.35, rest: false };
  function stepLander(dt) {
    if (drop.wait > 0) {
      drop.wait -= dt;
      if (drop.wait <= 0) { drop.y = 190; drop.vy = 0; drop.rest = false; }
    } else if (!drop.rest) {
      drop.vy -= G * dt;
      drop.y += drop.vy * dt;
      if (drop.y <= 0) {
        drop.y = 0;
        var hit = -drop.vy;
        drop.sq.v -= hit * KICK;
        if (hit < 260) { drop.vy = 0; drop.rest = true; drop.wait = 1.1; }
        else drop.vy = hit * 0.42;
      }
    }
    spring(drop.sq, 1, dt);
    var air = drop.y > 0 ? Math.min(Math.abs(drop.vy) / 2200, 1) * 0.14 : 0;
    var sy = Math.max(drop.sq.x, 0.5) + air;
    var sx = 1 + (1 - sy) * 0.8;
    lander.style.transform = 'translateY(' + (-drop.y) + 'px) scale(' + sx.toFixed(3) + ',' + sy.toFixed(3) + ')';
  }

  // Stack: a new Stackle drops onto the pile with gravity; the impact squashes the ones below it.
  var cells = items.map(function () { return { y: 400, vy: 0, sq: { x: 1, v: 0 }, shown: false, landed: false }; });
  var count = 1, pause = 0;
  function show(n) {
    cells.forEach(function (c, i) {
      if (i < n) { if (!c.shown) { c.shown = true; c.landed = false; c.y = 300 + i * 40; c.vy = 0; } }
      else { c.shown = false; c.landed = false; c.y = 400; c.vy = 0; }
    });
  }
  function stepStack(dt) {
    var base = GROUND;
    items.forEach(function (el, i) {
      var c = cells[i];
      if (!c.shown) { el.style.opacity = '0'; return; }
      el.style.opacity = '1';
      var rest = base;
      if (c.y > rest) {
        c.vy -= G * dt;
        c.y += c.vy * dt;
        if (c.y <= rest) {
          var hit = -c.vy;
          c.y = rest; c.vy = 0; c.landed = true;
          // Impact squashes this one and, less and less, everyone below it.
          for (var j = i; j >= 0; j -= 1) cells[j].sq.v -= hit * KICK * Math.pow(0.6, i - j);
        }
      } else {
        c.y = rest; c.landed = true;
      }
      var load = 0;
      for (var k = i + 1; k < cells.length; k += 1) if (cells[k].shown && cells[k].landed) load += 1;
      spring(c.sq, 1 - 0.06 * load, dt);
      var sy = Math.max(c.sq.x, 0.5), sx = 1 + (1 - sy) * 0.8;
      el.style.bottom = c.y.toFixed(1) + 'px';
      el.style.transform = 'scale(' + sx.toFixed(3) + ',' + sy.toFixed(3) + ')';
      base = c.y + H * STEP * sy;
    });
  }

  if (reduce) {
    lander.style.transform = 'none';
    items.forEach(function (el, i) { el.style.opacity = '1'; el.style.bottom = (GROUND + i * H * STEP * 0.88) + 'px'; el.style.transform = 'scale(' + (1 + 0.04 * (3 - i)) + ',' + (1 - 0.06 * (3 - i)) + ')'; });
    return;
  }
  show(1);
  var last = performance.now();
  function frame(now) {
    var dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    stepLander(dt);
    pause -= dt;
    if (pause <= 0) {
      var settled = cells.every(function (c) { return !c.shown || c.landed; });
      if (settled) {
        count = count >= 4 ? 1 : count + 1;
        show(count);
        pause = count === 1 ? 0.6 : 0.9;
      }
    }
    stepStack(dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
</script>
</body>
</html>
`;
writeFileSync(join(OUT, 'index.html'), html);
console.log('ok');
