// The spell cards: progress chips, cast counters and the screen-reader announcements.

const PULSE_MS = 600;

export function createPanel(panel, announcer) {
  const cards = {};
  for (const element of panel.querySelectorAll('[data-spell]')) {
    cards[element.dataset.spell] = {
      element,
      chips: element.querySelectorAll('.chip'),
      counter: element.querySelector('.count'),
      steps: new Map(), // tracked hand id → step, only for hands with progress
      casts: 0,
      timer: 0,
    };
  }

  // Shows the furthest of the hands. A card that just cast keeps every chip lit for a moment.
  function paint(card) {
    const step = card.timer ? card.chips.length : Math.max(0, ...card.steps.values());
    card.chips.forEach((chip, i) => chip.classList.toggle('lit', i < step));
  }

  function progress({ spell, hand, step }) {
    if (step) cards[spell].steps.set(hand, step);
    else cards[spell].steps.delete(hand);
    paint(cards[spell]);
  }

  // Emptied first, so that the same news twice in a row is announced twice.
  function announce(card, news) {
    announcer.textContent = '';
    setTimeout(() => {
      announcer.textContent = `${card.element.querySelector('h2').textContent} ${news}`;
    }, 50);
  }

  // The chips are cleared by the progress report that comes with it.
  const fizzle = ({ spell }) => announce(cards[spell], 'fizzled');

  function cast({ spell }) {
    const card = cards[spell];
    card.counter.textContent = `×${++card.casts}`;
    clearTimeout(card.timer);
    card.element.classList.remove('cast');
    void card.element.offsetWidth; // restarts the CSS animation
    card.element.classList.add('cast');
    card.timer = setTimeout(() => {
      card.timer = 0;
      card.element.classList.remove('cast');
      paint(card);
    }, PULSE_MS);
    paint(card);
    announce(card, 'cast');
  }

  return { progress, cast, fizzle };
}
