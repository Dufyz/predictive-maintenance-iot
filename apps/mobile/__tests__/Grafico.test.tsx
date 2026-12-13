import { fireEvent, render, screen } from '@testing-library/react-native';
import { Grafico } from '../src/Grafico';

const layout = { nativeEvent: { layout: { width: 240, height: 96, x: 0, y: 0 } } };

async function montar(valores: (number | null)[], extra = {}) {
  await render(<Grafico titulo="RMS" unidade="×" valores={valores} cor="#123456" {...extra} />);
  const area = screen.getByTestId('grafico-area');
  await fireEvent(area, 'layout', layout);
}

const linhas = (): string[] => [...JSON.stringify(screen.toJSON()).matchAll(/"d":"([^"]*)"/g)].map((m) => m[1]);

test('antes do layout não desenha a linha', async () => {
  await render(<Grafico titulo="RMS" valores={[1, 2, 3]} cor="#fff" />);
  expect(linhas()).toHaveLength(0);
});

test('menos de dois pontos mostra aviso no lugar do gráfico', async () => {
  await montar([1]);
  expect(linhas()).toHaveLength(0);
  expect(screen.getByText('Sem dados suficientes para o gráfico')).toBeTruthy();
});

test('série válida vira uma linha de segmentos retos e mostra o valor atual', async () => {
  await montar([1, 3, 2, 5]);
  const [linha] = linhas();
  expect(linha).toMatch(/^M [\d.]+ [\d.]+ L /);
  expect(linha.match(/L /g)).toHaveLength(3);
  expect(screen.getByText('5.00×')).toBeTruthy();
});

test('valor nulo quebra a linha em segmentos', async () => {
  await montar([1, 2, null, 3, 4]);
  expect(linhas()[0].match(/M /g)).toHaveLength(2);
});

test('série constante não gera NaN', async () => {
  await montar([2, 2, 2]);
  expect(JSON.stringify(screen.toJSON())).not.toMatch(/NaN/);
});

test('referência e eixo do tempo aparecem com rótulos', async () => {
  await montar([0.9, 1.1, 1.4], { referencia: { valor: 1, rotulo: 'baseline' }, inicio: '10:00:00', fim: '10:01:00' });
  expect(JSON.stringify(screen.toJSON())).toContain('baseline');
  expect(screen.getByText('10:00:00')).toBeTruthy();
  expect(screen.getByText('10:01:00')).toBeTruthy();
});

test('sem valores o topo mostra traço', async () => {
  await montar([null, null]);
  expect(screen.getByText('—')).toBeTruthy();
});
