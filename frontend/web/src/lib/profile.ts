import { useEffect, useState } from 'react';
import { api } from './api.ts';

export const COMPUTER_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

// The profile time zone, loaded once. Uses the computer's zone until it loads or when there is
// no profile yet.
export function useProfileTimeZone(): string {
  const [timeZone, setTimeZone] = useState(COMPUTER_TIME_ZONE);

  useEffect(() => {
    let active = true;
    api
      .get<{ timezone?: string }>('/v1/profile')
      .then((profile) => {
        if (active && profile?.timezone) setTimeZone(profile.timezone);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return timeZone;
}
