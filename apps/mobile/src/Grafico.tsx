import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import { mono, Palette, useTheme } from './theme';

type Props = {
  titulo: string;
  unidade?: string;
  valores: (number | null)[];
  cor: string;
  referencia?: { valor: number; rotulo: string };
  casas?: number;
  inicio?: string;
  fim?: string;
  altura?: number;
};

const EIXO_Y = 40;
const PAD_V = 6;

export function Grafico({ titulo, unidade = '', valores, cor, referencia, casas = 2, inicio, fim, altura = 96 }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [w, setW] = useState(0);
  const validos = valores.filter((x): x is number => x !== null);
  const atual = [...valores].reverse().find((x) => x !== null);
  const f = (v: number) => v.toFixed(casas);

  let conteudo = null;
  if (w > 0 && validos.length >= 2) {
    const largura = w - EIXO_Y;
    let lo = Math.min(...validos, referencia?.valor ?? Infinity);
    let hi = Math.max(...validos, referencia?.valor ?? -Infinity);
    let faixa = hi - lo;
    if (faixa < 1e-9) faixa = Math.abs(hi) * 0.2 || 1;
    lo -= faixa * 0.12;
    hi += faixa * 0.12;
    const y = (v: number) => PAD_V + (1 - (v - lo) / (hi - lo)) * (altura - PAD_V * 2);
    const passo = largura / Math.max(valores.length - 1, 1);

    let linha = '';
    let aberto = false;
    let ultimo: { x: number; y: number } | null = null;
    valores.forEach((v, i) => {
      if (v === null) {
        aberto = false;
        return;
      }
      const p = { x: i * passo, y: y(v) };
      linha += `${aberto ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
      aberto = true;
      ultimo = p;
    });
    const fim_ = ultimo as { x: number; y: number } | null;
    const grade = [hi, (hi + lo) / 2, lo];

    conteudo = (
      <Svg width={w} height={altura}>
        {grade.map((g, i) => (
          <Line key={i} x1={0} x2={largura} y1={y(g)} y2={y(g)} stroke={colors.grid} strokeWidth={1} />
        ))}
        {grade.map((g, i) => (
          <SvgText key={`t${i}`} x={w - 2} y={y(g) + 3.5} fontSize={10} fill={colors.textFaint} textAnchor="end" fontFamily={mono}>
            {f(g)}
          </SvgText>
        ))}
        {referencia && (
          <>
            <Line
              x1={0}
              x2={largura}
              y1={y(referencia.valor)}
              y2={y(referencia.valor)}
              stroke={colors.textMuted}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
            <SvgText x={2} y={y(referencia.valor) - 3} fontSize={10} fill={colors.textMuted}>
              {referencia.rotulo}
            </SvgText>
          </>
        )}
        <Path d={linha.trim()} stroke={cor} strokeWidth={1.75} fill="none" strokeLinejoin="round" strokeLinecap="round" />
        {fim_ && <Circle cx={fim_.x} cy={fim_.y} r={3} fill={cor} />}
      </Svg>
    );
  }

  return (
    <View style={styles.box}>
      <View style={styles.topo}>
        <Text style={styles.titulo}>{titulo}</Text>
        <Text style={[styles.atual, { color: atual === undefined ? colors.textFaint : cor }]}>
          {atual === undefined ? '—' : `${f(atual)}${unidade}`}
        </Text>
      </View>
      <View testID="grafico-area" style={{ height: altura }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {conteudo ?? (
          <View style={styles.vazio}>
            <Text style={styles.vazioTxt}>Sem dados suficientes para o gráfico</Text>
          </View>
        )}
      </View>
      {conteudo && (inicio || fim) && (
        <View style={[styles.tempo, { marginRight: EIXO_Y }]}>
          <Text style={styles.tempoTxt}>{inicio}</Text>
          <Text style={styles.tempoTxt}>{fim}</Text>
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    box: { gap: 6 },
    topo: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
    titulo: { color: colors.textMuted, fontSize: 12, fontWeight: '500' },
    atual: { fontSize: 13, fontWeight: '600', fontFamily: mono },
    vazio: { flex: 1, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: colors.grid, borderStyle: 'dashed', borderRadius: 4 },
    vazioTxt: { color: colors.textFaint, fontSize: 12 },
    tempo: { flexDirection: 'row', justifyContent: 'space-between' },
    tempoTxt: { color: colors.textFaint, fontSize: 10, fontFamily: mono },
  });
