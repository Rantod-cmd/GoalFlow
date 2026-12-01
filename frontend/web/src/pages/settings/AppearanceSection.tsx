import { Monitor, Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { savedTheme, setTheme, type Theme } from '../../lib/theme.ts';
import { strings } from '../../strings.ts';

const s = strings.settings;
const OPTIONS: { value: Theme; label: string; Icon: typeof Sun }[] = [
  { value: 'system', label: s.themeSystem, Icon: Monitor },
  { value: 'light', label: s.themeLight, Icon: Sun },
  { value: 'dark', label: s.themeDark, Icon: Moon },
];

// Light, dark, or follow the computer. Saved on this device.
export function AppearanceSection() {
  const [theme, setChoice] = useState<Theme>(savedTheme);

  return (
    <section id="appearance" className="settings-section" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading" className="section-title">
        {s.appearanceTitle}
      </h2>
      <div className="segmented" role="radiogroup" aria-labelledby="appearance-heading">
        {OPTIONS.map(({ value, label, Icon }) => (
          <label key={value} className="segment">
            <input
              type="radio"
              name="theme"
              value={value}
              checked={theme === value}
              onChange={() => {
                setChoice(value);
                setTheme(value);
              }}
            />
            <span>
              <Icon size={16} aria-hidden="true" />
              {label}
            </span>
          </label>
        ))}
      </div>
    </section>
  );
}
