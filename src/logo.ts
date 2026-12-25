// Original lettering: every glyph is a set of centre lines on a 7-high grid, drawn with a heavy square stroke.
// The A is a house gable with a lit visor, the same shape as the Titan's bay door and the app icon.
const GLYPHS: Record<string, [width: number, path: string]> = {
  A: [4.4, 'M0 7.6V2.9L2.2.5 4.4 2.9V7.6'], D: [4, 'M0 0H2.6L4 1.4V5.6L2.6 7H0ZM0-.6V7.6'], E: [3.3, 'M3.9 0H0V7H3.9M0 3.5H3.3'],
  F: [3.3, 'M3.9 0H0V7.6M0 3.6H3.3'], H: [4, 'M0-.6V7.6M4-.6V7.6M0 3.5H4'], I: [0, 'M0-.6V7.6'], K: [4, 'M0-.6V7.6M4-.6V1.8L1.6 3.6 4 5.2V7.6M0 3.6H1.6'],
  L: [3.2, 'M0-.6V7H3.8'], M: [5.2, 'M0 7.6V0H.6L2.6 3 4.6 0H5.2V7.6'], N: [4.2, 'M0 7.6V0H.7L3.5 7H4.2V-.6'],
  O: [4.2, 'M1.3 0H2.9L4.2 1.3V5.7L2.9 7H1.3L0 5.7V1.3Z'], P: [4, 'M0 7.6V0H2.8L4 1.2V3L2.8 4.2H0'], R: [4, 'M0 7.6V0H2.8L4 1.2V2.8L2.8 4H0M2.4 4L4 5.4V7.6'],
  S: [3.9, 'M4.3 0H1.2L0 1.2V2.4L1.1 3.5H2.8L3.9 4.6V5.8L2.7 7H-.4'], T: [4, 'M-.6 0H4.6M2 0V7.6'], U: [4.1, 'M0-.6V5.7L1.3 7H2.8L4.1 5.7V-.6'],
  W: [5.6, 'M0-.6V7H.6L2.8 3.6 5 7H5.6V-.6'], X: [4.2, 'M0-.6V1.6L4.2 5.4V7.6M4.2-.6V1.6L0 5.4V7.6'],
};
const STROKE = 1.42;
const GAP = 0.62;

/** Lines share one width, so any name becomes a solid block. */
export function logo(lines: string[], label: string) {
  const W = 100;
  let y = 0;
  const rows = lines.map((line) => {
    let x = STROKE / 2;
    let body = '';
    for (const ch of line) {
      const [w, d] = GLYPHS[ch];
      body += `<path d="${d}" transform="translate(${x.toFixed(2)} ${STROKE / 2})"/>`;
      if (ch === 'A') body += `<path class="visor" d="M.71 4.75H3.69" transform="translate(${x.toFixed(2)} ${STROKE / 2})"/>`;
      x += w + STROKE + GAP;
    }
    const k = W / (x - GAP - STROKE / 2);
    const row = `<g transform="translate(0 ${y.toFixed(2)}) scale(${k.toFixed(4)})">${body}</g>`;
    y += (7 + STROKE) * k + 3.2;
    return row;
  });
  return `<svg class="logo" viewBox="0 0 ${W} ${(y - 3.2).toFixed(2)}" role="img" aria-label="${label}"><g fill="none" stroke="currentColor" stroke-width="${STROKE}" stroke-linejoin="miter" stroke-miterlimit="3">${rows.join('')}</g></svg>`;
}
