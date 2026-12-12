/**
 * The tour-language dropdown beside the Play button: a button that opens a
 * styled listbox. A native <select> was used first, but its open list is
 * drawn by the browser and cannot be styled to match the map.
 *
 * Follows the ARIA "select-only combobox" keyboard pattern: Enter, Space or
 * the arrows open it; the arrows, Home and End move; Enter or Space choose;
 * Escape or Tab close.
 */
export function mountLangMenu(root: HTMLElement, initial: string, onChange: (code: string) => void) {
  const button = root.querySelector<HTMLButtonElement>('[data-lang-btn]')!;
  const current = root.querySelector<HTMLElement>('[data-lang-current]')!;
  const menu = root.querySelector<HTMLElement>('[data-lang-menu]')!;
  const options = [...menu.querySelectorAll<HTMLElement>('[role="option"]')];
  let value = initial;
  let active = 0;

  const indexOf = (code: string) => Math.max(0, options.findIndex((o) => o.dataset.value === code));

  function show(code: string) {
    value = code;
    const opt = options[indexOf(code)];
    current.textContent = opt.textContent!.trim();
    current.lang = code;
    for (const o of options) o.setAttribute('aria-selected', String(o === opt));
  }

  function highlight(i: number) {
    active = (i + options.length) % options.length;
    options.forEach((o, k) => o.classList.toggle('is-active', k === active));
    menu.setAttribute('aria-activedescendant', options[active].id);
  }

  function open() {
    if (!menu.hidden) return;
    menu.hidden = false;
    root.classList.add('is-open');
    button.setAttribute('aria-expanded', 'true');
    highlight(indexOf(value));
    menu.focus();
    document.addEventListener('pointerdown', outside, true);
  }

  function close(refocus = true) {
    if (menu.hidden) return;
    menu.hidden = true;
    root.classList.remove('is-open');
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    if (refocus) button.focus();
  }

  function choose(i: number) {
    const code = options[i].dataset.value!;
    close();
    if (code === value) return;
    show(code);
    onChange(code);
  }

  function outside(e: Event) {
    if (!root.contains(e.target as Node)) close(false);
  }

  button.addEventListener('click', () => (menu.hidden ? open() : close()));
  button.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open();
    }
  });
  menu.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowDown': highlight(active + 1); break;
      case 'ArrowUp': highlight(active - 1); break;
      case 'Home': highlight(0); break;
      case 'End': highlight(options.length - 1); break;
      case 'Enter':
      case ' ': choose(active); break;
      case 'Escape': close(); break;
      case 'Tab': close(false); return;
      default: return;
    }
    e.preventDefault();
  });
  options.forEach((o, i) => {
    o.addEventListener('pointermove', () => highlight(i));
    o.addEventListener('click', () => choose(i));
  });

  show(initial);
}
