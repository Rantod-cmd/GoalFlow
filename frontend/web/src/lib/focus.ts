// After a row is deleted its button is gone, so keyboard focus would fall back to the page start.
// Moves focus to the list's heading instead. The heading needs tabIndex={-1}.
export function focusHeading(id: string) {
  document.getElementById(id)?.focus();
}
