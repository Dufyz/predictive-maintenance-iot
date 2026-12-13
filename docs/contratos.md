# Contratos e permissões

Eventos, tópicos MQTT, payloads e permissões entre os componentes.

## Eventos e tópicos

### Contrato de eventos v1

```json
{
  "schemaVersion": 1,
  "eventId": "esp32-07-1789612330-3",
  "eventType": "medicao.vibracao",
  "deviceId": "esp32-07",
  "entityId": "motor-linha3-02",
  "sequence": 3,
  "eventTime": "2026-09-17T02:32:15Z",
  "quality": "VALIDO",
  "motivo": null,
  "data": { "rms_x": 1.379, "rms_y": 0.011, "rms_z": 0.012, "rms_resultante": 1.379,
            "pico": 1.97, "curtose": 1.5, "freq_dominante": 29.4 }
}
```
| `eventType` | `data` |
|---|---|
| `medicao.vibracao` | `rms_x`, `rms_y`, `rms_z`, `rms_resultante`, `pico` (g), `curtose`, `freq_dominante` (Hz) |
| `medicao.temperatura` | `temp_carcaca`, `temp_ambiente`, `delta_t` (°C) |
| `maquina.mudanca_operacao` | `estado`, `anterior`, `rms_resultante` |

- `eventId = deviceId-bootId-sequence`; `bootId` = horário NTP no boot → único mesmo após reinício (chave de deduplicação).
- `eventTime` em UTC (NTP). Se o evento for do buffer, `eventTime` é o da medição, não o do envio.
- Com medição inválida, `data` pode ser `null`.
- `temperaturaDe` (opcional, só na vibração): `entityId` do ativo cujas temperaturas devem ser usadas.
- O hub rejeita e registra no log mensagens sem os campos de identificação, sem os valores numéricos obrigatórios ou com `entityId` contendo `/`, `+` ou `#`.

### Tópicos de eventos

| Tópico | Conteúdo | QoS | Retido |
|---|---|---|---|
| `pdm/esp32-07/medicao/vibracao` | evento `medicao.vibracao` | 1 | não |
| `pdm/esp32-07/medicao/temperatura` | evento `medicao.temperatura` | 1 | não |
| `pdm/esp32-07/maquina/mudanca_operacao` | evento `maquina.mudanca_operacao` | 1 | sim |
| `pdm/esp32-07/status` | `ONLINE` ao conectar · `OFFLINE` (last will) | 1 | sim |

- Tópico = `pdm/<deviceId>/` + `eventType` com `.` trocado por `/`. O consumer assina `pdm/#`.
- **QoS 1:** o nó espera o PUBACK do broker (timeout 5 s). Sem PUBACK, o evento continua no buffer e é reenviado — o consumer pode receber repetição e deduplica por `eventId`.
- **Last will:** se a conexão cair sem DISCONNECT (queda real ou botão), o broker publica `OFFLINE` em nome do nó. O silêncio fica visível.
- **Reconexão:** nova tentativa a cada 5 s.
- Autenticação por usuário/senha (`esp32-07`) e ACL: o nó só publica em `pdm/esp32-07/#`. Sem TLS (protótipo): pelo túnel ngrok a senha trafega em claro.

## Decisões e comandos

### Payload da decisão

A aplicação espera receber pacotes com a seguinte estrutura no tópico `consumer/+/decisao`:

```json
{
  "entityId": "motor-linha3-02",
  "decisao": "CRITICO",
  "timestamp": "2026-10-16T12:54:55Z",
  "rmsNorm": 2.15,
  "curtoseMax": 6.2,
  "deltaT": 15.0
}
```

*Nota: Atributos como `rmsNorm`, `curtoseMax` e `deltaT` são opcionais dependendo do estado (ex: omitidos em `SEM_COMUNICACAO` ou `NAO_AVALIAVEL`). O frontend trata valores ausentes exibindo `--`.*

`rmsNorm` é o RMS da **última** medição dividido pela baseline, para o painel responder em segundos; o estado (`decisao`) continua exigindo degradação sustentada na janela de 30 s (mediana e fração de excedentes).

### Comandos de manutenção

O app publica `{"acao": "INICIAR_MANUTENCAO" | "ENCERRAR_MANUTENCAO", "origem": "<clientId>"}` em
`app/<entityId>/comando`. O consumer:

- ignora ativos que nunca enviaram evento e ações desconhecidas;
- ao **iniciar**, passa a publicar `MANUTENCAO` para o ativo (o diagnóstico fica suspenso, mesmo com vibração anômala ou silêncio do nó);
- ao **encerrar**, descarta a linha de base e as janelas: o ativo passou por intervenção, então o hub a reaprende (`DADOS_INSUFICIENTES` → `NORMAL`);
- publica o estado em `consumer/<entityId>/manutencao` com `retain`. O nó assina esse tópico e pisca o LED em branco. O próprio consumer também o assina, então uma manutenção em andamento sobrevive ao reinício do hub.

### Canal de volta (hub → nó)

O nó assina `consumer/motor-linha3-02/manutencao` (QoS 1) a cada conexão. O consumer publica ali, com `retain`, o estado de manutenção decidido a partir do app, então um nó que reinicia recebe o estado atual logo após assinar. O laço lê o canal sem bloquear (`check_msg`) uma vez por segundo. Com o enlace caído vale o vermelho; ao reconectar, o estado retido volta.

## Acesso ao broker

### Autenticação e autorização

`allow_anonymous false`: toda conexão precisa de usuário e senha (hashes em `apps/broker/passwd`; senhas fictícias de trabalho acadêmico). Permissões em `apps/broker/acl`:

| Usuário | Senha | Lê | Escreve |
|---|---|---|---|
| `esp32-07` | `esp32123` | `consumer/motor-linha3-02/manutencao` (estado de manutenção do próprio ativo) | `pdm/esp32-07/#` |
| `consumer` | `consumer123` | `pdm/#`, `app/#`, `consumer/#` | `consumer/#` |
| `mobile` | `mobile123` | `consumer/#` | `app/#` (comandos), `pdm/mobile/#` (celular como sensor) |
| `admin` | `admin123` | `#` | `#` |

O app não fala direto com o nó: o comando vai para o hub (`app/<ativo>/comando`), que o valida e publica o estado retido em `consumer/<ativo>/manutencao`, assinado pelo nó. Para criar um usuário novo, rode dentro de `apps/broker/`: `docker run --rm -v "$PWD:/w" eclipse-mosquitto:2 mosquitto_passwd -b /w/passwd <usuario> <senha>`.

Limitação: sem TLS, a senha cruza o túnel ngrok em texto claro (aceitável no protótipo; produção exigiria listener TLS na 8883).
