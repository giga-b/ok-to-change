// The words on an "Act as" button.
/** "Sam Ortiz (Catering)", or "Dana Lee asks" for the person who asks. The team is left out when the name already says it. */
export function actAsLabel({ as, name, label }) {
  if (!label || name.startsWith(label)) return name;
  return as ? `${name} (${label})` : `${name} ${label}`;
}
