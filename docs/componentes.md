# Componentes

Detalhes de funcionamento de cada parte. Para executar o projeto, ver o [README](../README.md).

## Nó sensor (`apps/publisher`)

### Montagem

| Componente | Pino | Papel |
|---|---|---|
| MPU6050 | 21 (SDA) / 22 (SCL) | vibração |
| DS18B20 carcaça | 18 | temperatura da carcaça |
| DS18B20 ambiente | 19 | temperatura ambiente |
| Botão | 4 | cortar / restabelecer enlace (simulado) |
| LED RGB + 3× 220 Ω | 25 / 26 / 27 | estado do nó |

Cada DS18B20 fica em um barramento próprio: evita depender da ordem de varredura do 1-Wire.

### Funcionamento

| A cada | O quê |
|---|---|
| 2 s | converte temperaturas; lê 750 ms depois (sem bloquear) → `medicao.temperatura` |
| 2 s | janela de 64 amostras a ~100 Hz → indicadores → `medicao.vibracao`; se o estado operacional mudar → `maquina.mudanca_operacao` |
| 50 ms | mantém a conexão MQTT, publica eventos do buffer (mais antigo primeiro) por até 300 ms, atualiza LED |
| 1 s | lê o canal de comando (estado de manutenção) sem bloquear |

**Vibração.** Cada amostra = leitura real do MPU6050 + `A·sin(2π·29,6·t)` na direção do deslocamento do acelerômetro + ruído, com `A = ‖a − a_repouso‖` (repouso = 0, 0, 1 g; teto 4 g; zona morta 0,05 g), fixada pela primeira leitura de cada janela. No Wokwi, a intensidade é controlada pelos sliders de aceleração do MPU6050; `rms_resultante ≈ 0,707 × A`. Da janela: `rms_x/y/z`, `rms_resultante` (gravidade removida pela média), `pico`, `curtose` e `freq_dominante` (cruzamentos de zero com histerese).

**Estado operacional.** `LIGADA` se `rms_resultante ≥ 0,20 g`; `DESLIGADA` se `< 0,10 g`; entre os dois mantém o estado (histerese). A mudança só vale após **2 janelas** consecutivas. A classificação NORMAL/ATENÇÃO/CRÍTICO é do consumer.

### Validação

| Fluxo | `INVALIDO` quando (`motivo`) |
|---|---|
| Vibração | MPU6050 não responde (`mpu_sem_resposta`) · magnitude real fora de 0,05–8 g (`mpu_fora_de_faixa`) · `pico < rms_resultante` · RMS > 50 g · curtose fora de 1–50 |
| Temperatura | sensor ausente · fora de −10–150 °C · ambiente ≥ carcaça + 5 °C · variação > 5 °C/min em relação à leitura anterior (`salto_de_temperatura`) |

Evento inválido **é publicado** com `quality: "INVALIDO"` e `motivo` — o consumer registra a falha no log; nada some em silêncio.

### Buffer e enlace

Lista de até 100 eventos. Cheia → descarta o mais antigo e conta `perdidos`. Um evento só sai do buffer após o PUBACK.

| LED | Significado |
|---|---|
| azul | inicializando |
| verde | em dia |
| amarelo | drenando buffer |
| vermelho | desconectado ou buffer cheio |
| magenta | última leitura inválida |
| branco piscando | ativo em manutenção (comandado pelo app) |

### Roteiro de demonstração

1. **Máquina ligada:** deslocar o acelerômetro ~2 g (ex.: X = 2 g, Z = 1 g) → após 2 janelas, `[OPERACAO] DESCONHECIDO -> LIGADA`. Esperar ~15 s: o consumer aprende a linha de base com esse deslocamento; só depois variar a intensidade.
2. **Desligar:** voltar o acelerômetro ao repouso (0, 0, 1 g) → após ~10 s, evento `maquina.mudanca_operacao` com `DESLIGADA`.
3. **Falha de enlace (simulada):** botão → socket fechado sem DISCONNECT → `OFFLINE` aparece no `mosquitto_sub`, LED vermelho, `[BUFFER]` a cada evento. Botão de novo → `ONLINE`, LED amarelo, eventos atrasados chegam em ordem de `sequence` com `eventTime` original.
4. **Falha real do broker:** `docker compose stop mosquitto` → `[MQTT] envio falhou`, tentativas a cada 5 s; `docker compose start mosquitto` → reconecta e drena o buffer.
5. **Sensor solto:** alterar bruscamente o DS18B20 da carcaça → um evento `INVALIDO / salto_de_temperatura`, LED magenta; a leitura seguinte já é válida.
6. **Manutenção pelo app:** no app, em **Ativos**, tocar em **Iniciar manutenção** no card do `motor-linha3-02` → `[MANUTENCAO] iniciada` no console e LED branco piscando; o card fica Manutenção. **Encerrar manutenção** → LED volta ao normal e o hub reaprende a linha de base.
7. **Acelerômetro com defeito:** zerar os três eixos do MPU6050 (diferente do repouso, que mantém Z = 1 g) → `INVALIDO / mpu_fora_de_faixa`.

### Limitações declaradas

- A oscilação é **sintetizada** sobre a leitura real: o Wokwi só oferece valores estáticos no MPU6050, então o acelerômetro controla a *intensidade* (deslocamento em relação ao repouso) e não a forma de onda. O processamento é real; o fenômeno, não. No hardware real, `SIMULAR_VIBRACAO = False` em `sensores.py` desliga a injeção (e convém configurar o filtro passa-baixa do MPU, registrador 0x1A, por causa de aliasing a 100 Hz).
- A linha de base do consumer é o deslocamento em que o acelerômetro está nos primeiros ~15 s após o boot.
- A janela de vibração bloqueia o laço por ~0,64 s a cada 2 s (o botão usa interrupção e não é perdido).
- `freq_dominante` por cruzamentos de zero tem resolução de ~0,8 Hz; a curtose de uma senoide pura é 1,5, então a curtose só varia com ruído.
- Buffer em RAM: reiniciar o ESP32 perde os eventos pendentes.
- QoS 1 confirma só a entrega ao broker, não que o consumer validou ou processou o evento.
- O publish QoS 1 bloqueia o laço até o PUBACK (pelo túnel, tipicamente centenas de ms).
- O endereço do ngrok gratuito muda a cada reinício: é preciso atualizar `main.py`.

## Hub (`apps/consumer`)

### Nós só de vibração (celular como sensor)

O app pode publicar `medicao.vibracao` (contrato v1) a partir do acelerômetro do celular, em `pdm/mobile/<deviceId>/...`. Um ativo que nunca enviou temperatura é avaliado só por vibração: não exige o mínimo de amostras de temperatura e a regra usa apenas RMS e curtose (`CRITICO` exige RMS ≥ 2× a baseline **e** curtose ≥ 6; `ATENCAO`, 80% das janelas acima de 1,5× a baseline). A baseline de RMS tem piso de 0,02 g, para um sensor parado (só ruído) não gerar RMS normalizado enorme.

**Temperatura emprestada.** O celular não tem termômetro. Quando ele está apoiado numa máquina, o evento de vibração traz o campo opcional `"temperaturaDe": "<entityId>"`, e o consumer usa as temperaturas desse ativo (o DS18B20 do ESP32) na janela do celular: o card do celular passa a ter ΔT, e as regras térmicas (`ATENCAO` com ΔT ≥ baseline + 10 °C, `CRITICO` com RMS ≥ 2× e ΔT ≥ baseline + 20 °C) valem também para ele. Sem o campo, o ativo volta a ser avaliado só por vibração.

### Eventos simulados

`apps/consumer/ferramentas/mock_publisher.py` publica eventos sintéticos do contrato v1
direto no broker local:

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r apps/consumer/requirements.txt

python3 apps/consumer/ferramentas/mock_publisher.py --cenario normal
python3 apps/consumer/ferramentas/mock_publisher.py --cenario atencao
python3 apps/consumer/ferramentas/mock_publisher.py --cenario critico
python3 apps/consumer/ferramentas/mock_publisher.py --cenario desligada
python3 apps/consumer/ferramentas/mock_publisher.py --cenario invalido
python3 apps/consumer/ferramentas/mock_publisher.py --cenario duplicata
python3 apps/consumer/ferramentas/mock_publisher.py --cenario sem_comunicacao
```

A janela é de 30s (mínimo de 3 amostras de cada tipo) e o ΔT usa a média das 3 últimas temperaturas, para uma mudança no sensor aparecer em poucos segundos. A janela segue o **relógio do próprio nó** (o maior `eventTime` recebido dele), não o relógio do hub: no Wokwi a simulação roda mais devagar que o tempo real e o `eventTime` do ESP32 chega dezenas de segundos atrasado (medimos ~95 s, crescendo), o que esvaziaria uma janela pelo relógio do hub. A falta de comunicação (`SEM_COMUNICACAO`, 15 s) continua medida pela chegada dos eventos. Na temperatura emprestada, o celular usa as temperaturas da máquina na janela do relógio dela. O `rmsNorm` publicado é o da última medição (o painel responde em segundos), mas a decisão usa a mediana e a fração de excedentes da janela inteira. A cada ciclo o consumer publica a decisão atual (com `retain`), não só quando ela muda, para o dashboard ter métricas novas a cada 2s e mostrar o último estado ao abrir.

Rode `docker compose logs -f consumer` numa aba e o cenário desejado em outra. Nos cenários `atencao`/`critico`, uma rajada curta define a baseline e, ~12 s depois, vem a anômala. A espera garante que o hub avalie (a cada 2 s) e aprenda a baseline antes da anomalia. Como as duas rajadas caem na mesma janela de 30 s, a anômala é bem maior, para passar de 80% das amostras. Entre um cenário e outro, espere 30 s para a janela esvaziar.

### Persistência (TimescaleDB)

O consumer grava no TimescaleDB enquanto roda (`db.py`, thread própria, em lotes):
`medicoes_vibracao` e `medicoes_temperatura` (só eventos `VALIDO`) e `decisoes` (só quando o estado do ativo muda). Esquema em `db/schema.sql` (hypertables, compressão após 7 dias, retenção de 1 ano nas medições), aplicado automaticamente na conexão (`DB_APLICAR_SCHEMA=1`).

O `docker-compose.yml` da raiz já sobe o banco e configura a conexão. Para usar um banco externo, ajuste as variáveis `POSTGRES_*` do serviço `consumer`. Sem `POSTGRES_HOST` a gravação fica desabilitada. Se o banco cair, o hub segue decidindo e tenta de novo a cada 5 s (fila de até 5000 itens; excedendo, descarta os mais antigos).

## Dashboard (`apps/dashboard`)

### Estados e cores

Mesma paleta e rótulos do app mobile, em tema claro. O estado aparece na barra lateral do card e no rótulo com um quadradinho colorido:

| Estado (`decisao`) | Rótulo | Classe CSS | Cor | Comportamento |
|---|---|---|---|---|
| **`NORMAL`** | Normal | `.state-normal` | `#2f9e6b` | — |
| **`ATENCAO`** | Atenção | `.state-atencao` | `#d08a12` | — |
| **`CRITICO`** | Crítico | `.state-critico` | `#d64545` | Borda inteira vermelha |
| **`SEM_COMUNICACAO`** | Sem sinal | `.state-desconectado` | `#c0612b` | Perda de link de telemetria |
| **`DADOS_INSUFICIENTES`**| Baseline | `.state-aguardando` | `#5b7bb5` | Acumulando amostras da janela |
| **`NAO_AVALIAVEL`** | Desligada | `.state-desligado` | `#8a8f98` | Cartão com opacidade reduzida |
| **`MANUTENCAO`** | Manutenção | `.state-manutencao` | `#7c6bb8` | Diagnóstico suspenso pelo app/dashboard |

Cada card tem dois gráficos (Chart.js, sem suavização): **RMS normalizado**, com a linha tracejada da baseline (1,0×), e **ΔT carcaça − ambiente**. Um resumo no topo conta ativos normais, em atenção e críticos.

**Manutenção:** o botão do card publica o mesmo comando do app em `app/<entityId>/comando` (`INICIAR_MANUTENCAO` / `ENCERRAR_MANUTENCAO`). O botão fica em "Aguardando o hub…" até o hub entrar ou sair de manutenção; sem resposta em 8 s, ele é liberado com um aviso.

## App móvel (`apps/mobile`)

Equivalente mobile do `apps/dashboard`: conecta ao broker Mosquitto por **MQTT sobre WebSocket (porta 9001)**, assina `consumer/+/decisao` e mostra, por ativo, estado (Normal/Atenção/Crítico/…), RMS Norm, ΔT, curtose, gráficos de tendência e histórico de mudanças de estado. Vibra ao entrar em estado **Crítico** (desativável).

Além de ler, o app **interage com o circuito**:

- **Modo manutenção (aba Ativos):** o botão do card publica um comando em `app/<ativo>/comando`. O hub suspende o diagnóstico do ativo (estado `MANUTENCAO`) e repassa o estado ao nó, que pisca o LED em branco. Ao encerrar, o hub reaprende a linha de base. O botão só confirma quando o hub entra ou sai de manutenção, e avisa se ele não responder em 8 s.
- **Celular como sensor de vibração (aba Sensor):** o acelerômetro (`expo-sensors`, já incluso no Expo Go) é lido a ~100 Hz. A cada 2 s o app calcula RMS, pico, curtose e frequência dominante **com o mesmo algoritmo do ESP32** (`apps/mobile/src/sensor.ts` ↔ `apps/publisher/sensores.py`) e publica um evento `medicao.vibracao` do contrato v1 em `pdm/mobile/<id>/medicao/vibracao`. O hub trata o celular como mais um ativo (`celular-<id>`). Como o celular não tem termômetro, ele usa sempre o DS18B20 do ESP32: o app escolhe sozinho a máquina do ESP32 (a que já publicou ΔT, o `motor-linha3-02`), os eventos levam `temperaturaDe` e o hub calcula o ΔT do celular com esse termômetro. A aba mostra também um gráfico do RMS medido no próprio celular. A transmissão continua ao trocar de aba.

Para demonstrar o sensor: celular parado na mesa ao iniciar (linha de base) → apoiado sobre algo que vibre ou balançado por ~25 s (Atenção) → vibração forte com batidas, que elevam a curtose (Crítico). Precisa de um celular real: o simulador iOS não tem acelerômetro.

## Operação do broker

O broker grava as mensagens retidas em disco (volume `broker_dados`), então elas sobrevivem a um reinício. Para começar do zero: `docker compose down -v`, que também apaga o banco.

### Acompanhar as mensagens

```bash
docker compose exec mosquitto mosquitto_sub -u admin -P admin123 -t 'pdm/#' -v
```

### Simular queda do broker

```bash
docker compose stop mosquitto    # o nó guarda eventos no buffer e tenta reconectar a cada 5 s
docker compose start mosquitto   # o nó reconecta e envia o que ficou pendente
```
