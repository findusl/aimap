import { errorMessage, request } from './api.js';

const lookupDelay = 150;

export function activateFolderPicker(container, { connectionPath, value = '', signal, onChange }) {
  const input = container.querySelector('input');
  const list = container.querySelector('[role="listbox"]');
  let selected = value;
  let failure = '';
  let activeIndex = -1;
  let lookup;
  let timer;
  input.value = selected;

  function close() {
    clearTimeout(timer);
    lookup?.abort();
    lookup = undefined;
    list.replaceChildren();
    list.hidden = true;
    activeIndex = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function highlight(index) {
    const previous = list.children[activeIndex];
    previous?.setAttribute('aria-selected', 'false');
    const option = list.children[index];
    activeIndex = index;
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }

  function choose(option) {
    selected = input.value = option.textContent;
    failure = '';
    close();
    onChange();
  }

  function search({ delay = 0, direction } = {}) {
    close();
    const controller = new AbortController();
    lookup = controller;
    const params = new URLSearchParams({ query: input.value });
    timer = setTimeout(async () => {
      try {
        const folders = await request(`${connectionPath}/folders?${params}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const options = folders.map((path, index) => {
          const option = document.createElement('li');
          option.id = `destination-option-${index}`;
          option.setAttribute('role', 'option');
          option.setAttribute('aria-selected', 'false');
          option.textContent = path;
          return option;
        });
        failure = folders.length ? '' : 'No matching destination folders.';
        list.replaceChildren(...options);
        list.hidden = options.length === 0;
        input.setAttribute('aria-expanded', String(!list.hidden));
        if (direction && options.length) highlight(direction === 'down' ? 0 : options.length - 1);
      } catch (error) {
        if (controller.signal.aborted) return;
        failure = errorMessage(error, 'Could not look up destination folders.');
      }
      lookup = undefined;
      onChange();
    }, delay);
  }

  input.addEventListener('input', () => {
    selected = failure = '';
    if (input.value) search({ delay: lookupDelay });
    else close();
    onChange();
  });

  input.addEventListener('focus', () => {
    if (input.value && !selected) search();
  });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      if (list.hidden) {
        search({ direction: down ? 'down' : 'up' });
      } else {
        const length = list.children.length;
        const next = activeIndex < 0 ? (down ? 0 : length - 1) : (activeIndex + (down ? 1 : -1) + length) % length;
        highlight(next);
      }
    } else if (event.key === 'Escape') {
      close();
    } else if (event.key === 'Enter' && !list.hidden) {
      event.preventDefault();
      if (activeIndex >= 0) choose(list.children[activeIndex]);
    }
  });

  // Keep keyboard focus on the combobox when a suggestion is selected with a pointer.
  list.addEventListener('mousedown', (event) => event.preventDefault());
  list.addEventListener('click', (event) => {
    const option = event.target.closest('[role="option"]');
    if (option) choose(option);
  });
  signal.addEventListener('abort', close, { once: true });

  return {
    get value() { return selected; },
    get error() { return failure; },
    setVisible(visible) {
      container.hidden = !visible;
      if (!visible) close();
    },
  };
}
