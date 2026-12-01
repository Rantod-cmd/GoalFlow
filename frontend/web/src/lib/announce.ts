import { useEffect } from 'react';

// Screen readers often miss a live region that appears together with its text, so status
// messages go through one region that is always on the page (#live-status in index.html).
export function announce(message: string) {
  const region = document.getElementById('live-status');
  if (!region) return;
  region.textContent = '';
  // Clearing first and setting the text a moment later makes a repeated message read again.
  window.setTimeout(() => {
    region.textContent = message;
  }, 50);
}

// Announces `message` each time it changes to a non-empty value.
export function useAnnounce(message: string | null | undefined) {
  useEffect(() => {
    if (message) announce(message);
  }, [message]);
}
