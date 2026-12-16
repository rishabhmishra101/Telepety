const allowed = {
  setup: ['pet', 'caller'],
  pet: ['ringing', 'live'],
  caller: ['calling', 'pet'],
  calling: ['live', 'caller'],
  ringing: ['live', 'pet'],
  live: ['pet', 'caller'],
};

export class AppState {
  current = 'setup';
  listeners = new Set();
  transition(next, detail = {}) {
    if (!allowed[this.current]?.includes(next)) throw new Error(`Invalid screen transition: ${this.current} → ${next}`);
    this.current = next;
    this.listeners.forEach((listener) => listener(next, detail));
  }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
}
