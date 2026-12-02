'use client';

import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';

type ThemeMode = 'system' | 'light' | 'dark';
const modes: ThemeMode[] = ['system', 'light', 'dark'];

export function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>('system');

  useEffect(() => {
    const saved = window.localStorage.getItem('meetily-theme');
    if (saved === 'light' || saved === 'dark') setMode(saved);
  }, []);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      document.documentElement.classList.toggle('dark', mode === 'dark' || (mode === 'system' && preference.matches));
    };
    applyTheme();
    preference.addEventListener('change', applyTheme);
    return () => preference.removeEventListener('change', applyTheme);
  }, [mode]);

  const Icon = mode === 'dark' ? Moon : mode === 'light' ? Sun : Monitor;
  const nextMode = modes[(modes.indexOf(mode) + 1) % modes.length];

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={`Theme: ${mode}. Switch to ${nextMode}`}
      title={`Theme: ${mode}. Switch to ${nextMode}`}
      onClick={() => {
        window.localStorage.setItem('meetily-theme', nextMode);
        setMode(nextMode);
      }}
    >
      <Icon aria-hidden="true" />
    </Button>
  );
}
