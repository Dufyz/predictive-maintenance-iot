import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AtivoCard } from './src/AtivoCard';
import { DECISAO_META, DEFAULT_SETTINGS, Settings } from './src/config';
import { SensorScreen } from './src/SensorScreen';
import { SettingsScreen } from './src/Settings';
import { mono, Palette, radius, ThemeProvider, useTheme } from './src/theme';
import { useMqtt } from './src/useMqtt';
import { useSensorVibracao } from './src/useSensorVibracao';

const KEY = 'pdm:settings';
const COR_STATUS = { online: '#2f9e6b', conectando: '#d08a12', offline: '#8a8f98', erro: '#d64545' } as const;
const TXT_STATUS = { online: 'Online', conectando: 'Conectando', offline: 'Offline', erro: 'Erro' } as const;

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <Main />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Main() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [alertas, setAlertas] = useState(true);
  const [aba, setAba] = useState<'ativos' | 'sensor' | 'config'>('ativos');
  const [agora, setAgora] = useState(Date.now());

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => setSettings(v ? { ...DEFAULT_SETTINGS, ...JSON.parse(v) } : DEFAULT_SETTINGS))
      .catch(() => setSettings(DEFAULT_SETTINGS));
  }, []);
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const { status, erro, ativos, publicar, comandarManutencao } = useMqtt(settings, alertas);
  const maquina = useMemo(() => {
    const ids = Object.keys(ativos).filter((id) => !id.startsWith('celular-')).sort();
    return ids.find((id) => ativos[id].pontos.some((p) => p.temp !== null)) ?? ids[0] ?? null;
  }, [ativos]);
  const sensor = useSensorVibracao(publicar, maquina);
  const idSensor = sensor.identidade?.entityId;
  const lista = useMemo(() => Object.values(ativos).sort((a, b) => a.entityId.localeCompare(b.entityId)), [ativos]);
  const cont = useMemo(() => {
    const c = { total: lista.length, ok: 0, atencao: 0, critico: 0 };
    lista.forEach((a) => {
      if (a.atual.decisao === 'NORMAL') c.ok++;
      else if (a.atual.decisao === 'ATENCAO') c.atencao++;
      else if (a.atual.decisao === 'CRITICO') c.critico++;
    });
    return c;
  }, [lista]);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Text style={styles.logo}>Monitor Preditivo</Text>
        <View style={styles.conexao}>
          <View style={[styles.dot, { backgroundColor: COR_STATUS[status] }]} />
          <Text style={styles.conexaoTxt}>{TXT_STATUS[status]}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {aba === 'ativos' ? (
          <>
            <View style={styles.resumo}>
              <Resumo styles={styles} n={cont.total} label="Ativos" cor={colors.text} />
              <Resumo styles={styles} n={cont.ok} label="Normais" cor={DECISAO_META.NORMAL.cor} />
              <Resumo styles={styles} n={cont.atencao} label="Atenção" cor={DECISAO_META.ATENCAO.cor} />
              <Resumo styles={styles} n={cont.critico} label="Críticos" cor={DECISAO_META.CRITICO.cor} />
            </View>
            {lista.length ? (
              lista.map((a) => <AtivoCard key={a.entityId} ativo={a} agora={agora} onManutencao={comandarManutencao} />)
            ) : (
              <View style={styles.vazio}>
                <Text style={styles.vazioTitulo}>{status === 'online' ? 'Aguardando decisões' : 'Sem conexão'}</Text>
                <Text style={styles.vazioTxt}>
                  {status === 'online'
                    ? 'Conectado ao broker. Os ativos aparecem assim que o consumer publicar.'
                    : `Não foi possível alcançar ${settings?.host}:${settings?.porta}.${erro ? `\n${erro}` : ''}\nConfira o IP em Ajustes.`}
                </Text>
              </View>
            )}
          </>
        ) : aba === 'sensor' ? (
          <SensorScreen
            sensor={sensor}
            online={status === 'online'}
            decisao={idSensor ? ativos[idSensor]?.atual.decisao : undefined}
            deltaT={idSensor ? ativos[idSensor]?.atual.deltaT : undefined}
            maquina={maquina}
          />
        ) : (
          settings && (
            <SettingsScreen
              settings={settings}
              alertas={alertas}
              onAlertas={setAlertas}
              onSave={(s) => {
                AsyncStorage.setItem(KEY, JSON.stringify(s)).catch(() => {});
                setSettings(s);
                setAba('ativos');
              }}
            />
          )
        )}
      </ScrollView>

      <View style={[styles.tabbar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        {(
          [
            ['ativos', 'Ativos'],
            ['sensor', 'Sensor'],
            ['config', 'Ajustes'],
          ] as const
        ).map(([k, label]) => (
          <Pressable key={k} style={styles.tab} onPress={() => setAba(k)} accessibilityRole="tab" accessibilityState={{ selected: aba === k }}>
            <View style={[styles.tabMarca, aba === k && { backgroundColor: colors.text }]} />
            <Text style={[styles.tabTxt, aba === k && { color: colors.text, fontWeight: '600' }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Resumo({ n, label, cor, styles }: { n: number; label: string; cor: string; styles: ReturnType<typeof makeStyles> }) {
  return (
    <View style={styles.resumoItem}>
      <Text style={[styles.resumoN, { color: n ? cor : styles.resumoL.color }]}>{n}</Text>
      <Text style={styles.resumoL}>{label}</Text>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  logo: { color: colors.text, fontSize: 18, fontWeight: '700' },
  conexao: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  conexaoTxt: { color: colors.textMuted, fontSize: 13 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  scroll: { padding: 16, paddingBottom: 32 },
  resumo: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 10,
    marginBottom: 12,
  },
  resumoItem: { flex: 1, paddingHorizontal: 12 },
  resumoN: { fontSize: 20, fontWeight: '600', fontFamily: mono },
  resumoL: { color: colors.textMuted, fontSize: 11, marginTop: 1 },
  vazio: { paddingVertical: 48, paddingHorizontal: 8, gap: 6 },
  vazioTitulo: { color: colors.text, fontSize: 16, fontWeight: '600' },
  vazioTxt: { color: colors.textMuted, lineHeight: 20, fontSize: 13 },
  tabbar: { flexDirection: 'row', backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  tab: { flex: 1, alignItems: 'center', paddingTop: 0, gap: 10 },
  tabMarca: { alignSelf: 'stretch', height: 2, backgroundColor: 'transparent' },
  tabTxt: { fontSize: 13, color: colors.textMuted },
});
