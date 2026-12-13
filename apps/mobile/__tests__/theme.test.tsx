import { renderHook } from '@testing-library/react-native';
import { ReactNode } from 'react';
import { ThemeProvider, useTheme } from '../src/theme';

const wrapper = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;

test('o app usa só o tema claro', async () => {
  const { result } = await renderHook(() => useTheme(), { wrapper });
  expect(result.current.colors.bg).toBe('#f3f3f1');
  expect(result.current.colors.text).toBe('#1b1d20');
});

test('sem provider também devolve o tema claro', async () => {
  const { result } = await renderHook(() => useTheme());
  expect(result.current.colors.surface).toBe('#ffffff');
});
