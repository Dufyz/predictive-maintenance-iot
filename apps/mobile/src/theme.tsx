import { createContext, ReactNode, useContext } from 'react';
import { Platform } from 'react-native';

const light = {
  bg: '#f3f3f1',
  surface: '#ffffff',
  surfaceAlt: '#f6f6f4',
  border: '#dcdcd8',
  grid: '#ececea',
  text: '#1b1d20',
  textMuted: '#5f646b',
  textFaint: '#9a9ea4',
  primary: '#1b1d20',
  onPrimary: '#ffffff',
  rms: '#2b6cb0',
  temp: '#c2621d',
};

export type Palette = typeof light;

export const radius = { sm: 4, md: 6, lg: 8, pill: 999 };
export const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

const ThemeCtx = createContext<{ colors: Palette }>({ colors: light });

export function ThemeProvider({ children }: { children: ReactNode }) {
  return <ThemeCtx.Provider value={{ colors: light }}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
