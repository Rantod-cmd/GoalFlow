import {
  CalendarClock,
  CalendarDays,
  CalendarOff,
  Clock,
  Database,
  GraduationCap,
  Palette,
  Wand2,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { strings } from '../strings.ts';
import { AppearanceSection } from './settings/AppearanceSection.tsx';
import { AutomationSection } from './settings/AutomationSection.tsx';
import { AvailabilitySection, ExceptionsSection } from './settings/AvailabilitySection.tsx';
import { CalendarSection } from './settings/CalendarSection.tsx';
import { DataSection } from './settings/DataSection.tsx';
import { LearningSection } from './settings/LearningSection.tsx';
import { ProfileSection } from './settings/ProfileSection.tsx';

const s = strings.settings;

const SECTIONS: { id: string; label: string; Icon: LucideIcon; needsProfile: boolean }[] = [
  { id: 'appearance', label: s.appearanceTitle, Icon: Palette, needsProfile: false },
  { id: 'rhythm', label: s.profileTitle, Icon: Clock, needsProfile: false },
  { id: 'availability', label: s.availabilityTitle, Icon: CalendarClock, needsProfile: true },
  { id: 'exceptions', label: s.exceptionsTitle, Icon: CalendarOff, needsProfile: true },
  { id: 'calendar', label: strings.calendar.title, Icon: CalendarDays, needsProfile: true },
  { id: 'learning', label: s.learningTitle, Icon: GraduationCap, needsProfile: true },
  { id: 'automation', label: s.automationTitle, Icon: Wand2, needsProfile: true },
  { id: 'data', label: s.dataTitle, Icon: Database, needsProfile: false },
];

// The id of the settings section nearest the top of the window, for the side navigation.
function useVisibleSection(ids: string[]) {
  const [visible, setVisible] = useState(ids[0] ?? '');
  const key = ids.join(',');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const top = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setVisible(top.target.id);
      },
      { rootMargin: '-90px 0px -55% 0px' },
    );
    for (const id of key.split(',')) {
      const element = document.getElementById(id);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [key]);
  return [visible, setVisible] as const;
}

// Settings: appearance, work rhythm, availability, one-off changes, learning, automatic
// rescheduling. Everything after the rhythm needs a saved profile first.
export function SettingsPage() {
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const profileReady = timeZone !== null;
  const sections = SECTIONS.filter((section) => profileReady || !section.needsProfile);
  const [visible, setVisible] = useVisibleSection(sections.map((section) => section.id));

  return (
    <div className="page settings">
      <div className="settings-layout">
        <div className="settings-nav">
          <h1 className="page-title">{s.title}</h1>
          <nav aria-label={s.sectionsLabel}>
            <ul>
              {sections.map(({ id, label, Icon }) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    aria-current={visible === id ? 'location' : undefined}
                    onClick={() => setVisible(id)}
                  >
                    <Icon size={17} aria-hidden="true" />
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="settings-content">
          <AppearanceSection />
          <ProfileSection onSaved={(profile) => setTimeZone(profile.timezone)} />
          {timeZone !== null && (
            <>
              <AvailabilitySection />
              <ExceptionsSection key={timeZone} timeZone={timeZone} />
              <CalendarSection />
              <LearningSection profileReady={profileReady} />
              <AutomationSection />
            </>
          )}
          <DataSection />
        </div>
      </div>
    </div>
  );
}
