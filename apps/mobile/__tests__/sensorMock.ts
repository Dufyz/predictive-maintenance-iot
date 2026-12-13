type Leitura = { x: number; y: number; z: number };
let ouvintes: ((l: Leitura) => void)[] = [];

export const Accelerometer = {
  isAvailableAsync: jest.fn(async () => true),
  setUpdateInterval: jest.fn(),
  addListener: jest.fn((fn: (l: Leitura) => void) => {
    ouvintes.push(fn);
    return { remove: jest.fn(() => (ouvintes = ouvintes.filter((o) => o !== fn))) };
  }),
};

export const emitirLeitura = (l: Leitura) => ouvintes.forEach((o) => o(l));
export const ouvintesAtivos = () => ouvintes.length;
export const resetSensor = () => {
  ouvintes = [];
  Accelerometer.isAvailableAsync.mockImplementation(async () => true);
  Accelerometer.setUpdateInterval.mockClear();
  Accelerometer.addListener.mockClear();
};
