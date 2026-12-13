import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { SENSOR } from '../src/config';
import { useSensorVibracao } from '../src/useSensorVibracao';
import { Accelerometer, emitirLeitura, ouvintesAtivos, resetSensor } from './sensorMock';

beforeEach(async () => {
  resetSensor();
  await AsyncStorage.clear();
});
afterEach(() => jest.useRealTimers());

async function montar(publicar = jest.fn(() => true)) {
  const r = await renderHook(() => useSensorVibracao(publicar));
  await waitFor(() => expect(r.result.current.identidade).not.toBeNull());
  return { ...r, publicar };
}

function janela(n: number, amp = 0.5) {
  for (let i = 0; i < n; i++) emitirLeitura({ x: amp * Math.sin(i), y: 0, z: 1 });
}

test('gera identidade estável e informa disponibilidade', async () => {
  const { result } = await montar();
  const id = result.current.identidade!;
  expect(id.entityId).toMatch(/^celular-[0-9a-f]+$/);
  expect(id.deviceId).toBe(id.entityId);
  expect(result.current.disponivel).toBe(true);
  expect(await AsyncStorage.getItem('pdm:sensorId')).toBe(id.entityId.replace('celular-', ''));
});

test('reaproveita o id salvo no aparelho', async () => {
  await AsyncStorage.setItem('pdm:sensorId', 'abc123');
  const { result } = await montar();
  expect(result.current.identidade!.entityId).toBe('celular-abc123');
});

test('acelerômetro indisponível', async () => {
  Accelerometer.isAvailableAsync.mockImplementation(async () => false);
  const { result } = await montar();
  expect(result.current.disponivel).toBe(false);
});

test('só lê o sensor enquanto a transmissão está ligada', async () => {
  const { result } = await montar();
  expect(ouvintesAtivos()).toBe(0);
  await act(async () => result.current.setAtivo(true));
  expect(ouvintesAtivos()).toBe(1);
  expect(Accelerometer.setUpdateInterval).toHaveBeenCalledWith(SENSOR.intervaloMs);
  await act(async () => result.current.setAtivo(false));
  expect(ouvintesAtivos()).toBe(0);
});

test('a cada janela publica um evento medicao.vibracao no tópico do celular', async () => {
  const { result, publicar } = await montar();
  jest.useFakeTimers();
  await act(async () => result.current.setAtivo(true));
  janela(100);
  await act(async () => jest.advanceTimersByTime(SENSOR.janelaMs));

  const id = result.current.identidade!;
  expect(publicar).toHaveBeenCalledTimes(1);
  const [topico, ev] = publicar.mock.calls[0] as any;
  expect(topico).toBe(`pdm/mobile/${id.deviceId}/medicao/vibracao`);
  expect(ev).toMatchObject({ eventType: 'medicao.vibracao', entityId: id.entityId, sequence: 1, quality: 'VALIDO' });
  expect(ev.data.rms_resultante).toBeGreaterThan(0.2);
  expect(result.current.enviados).toBe(1);
  expect(result.current.ultimo?.amostras).toBe(100);

  janela(100);
  await act(async () => jest.advanceTimersByTime(SENSOR.janelaMs));
  expect((publicar.mock.calls[1] as any)[1].sequence).toBe(2);
});

test('janela com poucas amostras é descartada', async () => {
  const { result, publicar } = await montar();
  jest.useFakeTimers();
  await act(async () => result.current.setAtivo(true));
  janela(SENSOR.minAmostras - 1);
  await act(async () => jest.advanceTimersByTime(SENSOR.janelaMs));
  expect(publicar).not.toHaveBeenCalled();
});

test('sem broker conta como não enviada', async () => {
  const { result } = await montar(jest.fn(() => false));
  jest.useFakeTimers();
  await act(async () => result.current.setAtivo(true));
  janela(100);
  await act(async () => jest.advanceTimersByTime(SENSOR.janelaMs));
  expect(result.current.enviados).toBe(0);
  expect(result.current.naoEnviados).toBe(1);
});

test('eventos levam a máquina do ESP32 para o hub usar o termômetro dela', async () => {
  const publicar = jest.fn(() => true);
  let maquina: string | null = 'motor-linha3-02';
  const r = await renderHook(() => useSensorVibracao(publicar, maquina));
  await waitFor(() => expect(r.result.current.identidade).not.toBeNull());
  jest.useFakeTimers();
  await act(async () => r.result.current.setAtivo(true));
  janela(100);
  await act(async () => jest.advanceTimersByTime(SENSOR.janelaMs));
  expect((publicar.mock.calls[0] as any)[1].temperaturaDe).toBe('motor-linha3-02');
  expect(r.result.current.historicoRms).toHaveLength(1);

  maquina = null;
  await r.rerender({});
  janela(100);
  await act(async () => jest.advanceTimersByTime(SENSOR.janelaMs));
  expect((publicar.mock.calls[1] as any)[1]).not.toHaveProperty('temperaturaDe');
});
