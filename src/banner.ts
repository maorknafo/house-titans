/** Bold elimination banner. Shown when the server reports an elimination. */
export function banner(parent: HTMLElement, title: string, detail: string, look = '') {
  parent.querySelector('.banner')?.remove();
  const el = document.createElement('div');
  el.className = `banner ${look}`;
  el.setAttribute('role', 'status');
  const strong = document.createElement('strong');
  const span = document.createElement('span');
  strong.textContent = title;
  span.textContent = detail;
  el.append(strong, span);
  parent.append(el);
  el.addEventListener('animationend', (e) => e.target === el && e.animationName === 'bar' && el.remove());
}
