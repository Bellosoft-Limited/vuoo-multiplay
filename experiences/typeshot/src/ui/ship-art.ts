// Ship art of TypeShot (three models, nose up, viewBox 512×512). Each body uses three tones of one colour
// (light, mid, dark) that `ships.ts` swaps for the player's colour; flames and cockpit stay as they are.

export interface ShipArt {
  svg: string;
  /** Original body tones: light, mid, dark. */
  tones: readonly [string, string, string];
}

export const SHIP_ART: readonly ShipArt[] = [
  {
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path d="M222 440 h18 l-9 52 z" fill="#FF8C42"/><path d="M226 440 h10 l-5 28 z" fill="#FFD166"/><path d="M272 440 h18 l-9 52 z" fill="#FF8C42"/><path d="M276 440 h10 l-5 28 z" fill="#FFD166"/><path d="M64 330 q6 -16 12 0 v74 h-12 z" fill="#24539A"/><path d="M436 330 q6 -16 12 0 v74 h-12 z" fill="#24539A"/><path d="M250 210 L70 390 L80 408 L250 370 Z" fill="#3D7DD8"/><path d="M262 210 L442 390 L432 408 L262 370 Z" fill="#24539A"/><circle cx="150" cy="352" r="10" fill="#FFD166"/><circle cx="362" cy="352" r="10" fill="#FFD166"/><path d="M244 384 L196 446 L244 436 Z" fill="#24539A"/><path d="M268 384 L316 446 L268 436 Z" fill="#24539A"/><path d="M256 60 C240 100 232 160 232 220 L230 432 L256 440 Z" fill="#7FB2F0"/><path d="M256 60 C272 100 280 160 280 220 L282 432 L256 440 Z" fill="#3D7DD8"/><rect x="222" y="426" width="18" height="16" rx="3" fill="#1B2A4A"/><rect x="272" y="426" width="18" height="16" rx="3" fill="#1B2A4A"/><ellipse cx="256" cy="162" rx="14" ry="38" fill="#1B2A4A"/><ellipse cx="251" cy="150" rx="5" ry="16" fill="#A9D8FF"/></svg>',
    tones: ['#7FB2F0', '#3D7DD8', '#24539A'],
  },
  {
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path d="M228 384 h18 l-9 54 z" fill="#FF8C42"/><path d="M232 384 h10 l-5 30 z" fill="#FFD166"/><path d="M266 384 h18 l-9 54 z" fill="#FF8C42"/><path d="M270 384 h10 l-5 30 z" fill="#FFD166"/><path d="M256 90 L202 230 L52 360 L92 380 L182 360 L212 400 L256 380 Z" fill="#FFA98A"/><path d="M256 90 L310 230 L460 360 L420 380 L330 360 L300 400 L256 380 Z" fill="#F06B4F"/><path d="M202 230 L52 360 L72 362 L206 246 Z" fill="#F06B4F"/><path d="M310 230 L460 360 L440 362 L306 246 Z" fill="#B5432F"/><path d="M256 120 L263 145 L256 340 L249 145 Z" fill="#FFD166"/><rect x="228" y="368" width="18" height="18" rx="3" fill="#3A1F1A"/><rect x="266" y="368" width="18" height="18" rx="3" fill="#3A1F1A"/><ellipse cx="256" cy="205" rx="17" ry="32" fill="#2A1B2E"/><ellipse cx="250" cy="194" rx="6" ry="13" fill="#FFE0D2"/></svg>',
    tones: ['#FFA98A', '#F06B4F', '#B5432F'],
  },
  {
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path d="M151 412 h18 l-9 50 z" fill="#FF8C42"/><path d="M155 412 h10 l-5 26 z" fill="#FFD166"/><path d="M343 412 h18 l-9 50 z" fill="#FF8C42"/><path d="M347 412 h10 l-5 26 z" fill="#FFD166"/><path d="M245 342 h22 l-11 60 z" fill="#FF8C42"/><path d="M250 342 h12 l-6 34 z" fill="#FFD166"/><rect x="150" y="378" width="212" height="16" rx="4" fill="#1B7A63"/><path d="M240 228 L104 248 L104 292 L240 302 Z" fill="#2BAE8E"/><path d="M272 228 L408 248 L408 292 L272 302 Z" fill="#1B7A63"/><path d="M242 160 L188 184 L188 196 L242 188 Z" fill="#1B7A63"/><path d="M270 160 L324 184 L324 196 L270 188 Z" fill="#1B7A63"/><path d="M148 176 q12 -30 24 0 L172 404 L148 404 Z" fill="#7EDDC4"/><path d="M340 176 q12 -30 24 0 L364 404 L340 404 Z" fill="#2BAE8E"/><rect x="150" y="402" width="20" height="12" rx="3" fill="#123B33"/><rect x="342" y="402" width="20" height="12" rx="3" fill="#123B33"/><path d="M256 104 C238 136 234 190 234 240 L240 334 L256 340 Z" fill="#7EDDC4"/><path d="M256 104 C274 136 278 190 278 240 L272 334 L256 340 Z" fill="#2BAE8E"/><rect x="245" y="330" width="22" height="14" rx="3" fill="#123B33"/><circle cx="160" cy="300" r="8" fill="#FFD166"/><circle cx="352" cy="300" r="8" fill="#FFD166"/><ellipse cx="256" cy="172" rx="13" ry="32" fill="#123B33"/><ellipse cx="251" cy="162" rx="5" ry="14" fill="#C8F5E8"/></svg>',
    tones: ['#7EDDC4', '#2BAE8E', '#1B7A63'],
  },
];
