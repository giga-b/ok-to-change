// Contract icon names -> UI Kit icon names. Anything else is passed through as a UI Kit name.
const GLYPHS = {
  food: 'takeout-food', chair: 'office-building', music: 'audio', test: 'flask', help: 'question-circle', horn: 'megaphone',
  shield: 'shield', truck: 'vehicle-car', cash: 'cash', user: 'person', home: 'home', bell: 'lobby-bell', clock: 'clock',
  cal: 'calendar', server: 'database', eye: 'eye-open', tag: 'tag', link: 'link',
};

export const ICON_NAMES = Object.keys(GLYPHS);
export const glyph = (name) => GLYPHS[name] ?? name ?? 'question-circle';

export const COLORS = ['blue', 'teal', 'green', 'lime', 'yellow', 'orange', 'red', 'magenta', 'purple', 'gray'];
export const color = (name) => (COLORS.includes(name) ? name : 'gray');
