# Arquitetura — Visões 4+1

Sistema de manutenção preditiva: um nó ESP32 mede vibração e temperatura de um motor, um hub local (consumer) decide o estado de saúde do ativo e um dashboard web e um app mobile mostram o resultado em tempo real. Pelo app ou pelo dashboard, o técnico coloca um ativo em manutenção, e o nó sinaliza isso no LED. O próprio celular também pode servir de sensor de vibração. Tudo se comunica por MQTT, e o histórico é gravado num TimescaleDB.

## Cenários (+1) — Casos de uso

![Casos de uso](diagramas/svg/casos-de-uso.svg)

- O **ativo** gera os sinais; o sistema mede e classifica sua saúde.
- O **técnico** acompanha o estado em tempo real, pelo navegador ou pelo celular, e é avisado quando um nó para de se comunicar.
- No **app mobile**, o celular vibra quando um ativo entra em estado crítico.
- Antes de intervir na máquina, o técnico a **coloca em manutenção** pelo app ou pelo dashboard: o diagnóstico fica suspenso (sem falso alarme durante o serviço) e o LED do nó pisca em branco. Ao encerrar, o hub reaprende a linha de base.
- Sem um nó instalado, o técnico pode **usar o celular como sensor**: apoiado na máquina, o acelerômetro do aparelho gera os mesmos indicadores do ESP32.
- O **PCM/gestor** usa a tendência e o histórico (guardado no TimescaleDB e, neste protótipo, consultado direto por SQL) para programar a manutenção.

## Visão lógica

![Visão lógica](diagramas/svg/logica.svg)

- O nó gera três tipos de **evento**: medição de vibração, medição de temperatura e mudança de operação (ligada/desligada). O celular gera só medições de vibração, no mesmo contrato v1.
- Para cada **ativo**, o hub mantém uma **janela** de 30 s de eventos e uma **linha de base** aprendida na primeira janela com dados suficientes (3 amostras de vibração e 3 de temperatura).
- A cada 2 s, o hub avalia cada ativo e emite uma **decisão**, nesta ordem de precedência: `MANUTENCAO` → `SEM_COMUNICACAO` (15 s sem eventos) → `DADOS_INSUFICIENTES` → `NAO_AVALIAVEL` (máquina desligada) → `CRITICO` → `ATENCAO` → `NORMAL`.
- `CRITICO` exige vibração alta (mediana do RMS ≥ 2× a base) **e** confirmação (curtose ≥ 6 ou ΔT ≥ base + 20 °C). `ATENCAO` exige 80 % das amostras acima de 1,5× a base ou ΔT ≥ base + 10 °C. Um pico isolado não dispara alarme.
- Um **comando de manutenção** (`INICIAR_MANUTENCAO` / `ENCERRAR_MANUTENCAO`) altera o ativo; ao encerrar, a linha de base e a janela são descartadas e reaprendidas.
- Um ativo sem termômetro (o celular) é avaliado só pela vibração. Se o evento traz `temperaturaDe`, o hub usa o ΔT do ativo indicado (a máquina em que o celular está apoiado).
- O **histórico** guarda as medições válidas e cada mudança de decisão.

## Visão de processo

![Visão de processo](diagramas/svg/processo.svg)

- O nó mede vibração e temperatura a cada 2 s, publica com **QoS 1** e só apaga um evento do buffer após a confirmação do broker.
- O hub **descarta duplicatas** pelo `eventId`, então reenvios não alteram a decisão.
- A cada ciclo de 2 s, a decisão de cada ativo é publicada com `retain` em `consumer/<ativo>/decisao`: o broker a entrega **ao dashboard e ao app ao mesmo tempo**, e um cliente que abre agora recebe o último estado na hora.
- A gravação no banco é **assíncrona e em lote**. Se o banco cai, o hub continua decidindo e tenta gravar de novo a cada 5 s.
- Se o enlace cai, o nó continua medindo e **reenvia o buffer** ao reconectar. O broker publica `OFFLINE` (last will) e, após 15 s de silêncio, o hub marca o ativo como `SEM_COMUNICACAO`.
- O estado operacional também é publicado com `retain`, e o broker persiste as mensagens retidas em disco: o hub recupera `DESLIGADA` e a manutenção mesmo depois de reiniciar.
- O hub **rejeita** mensagens fora do contrato e segue funcionando.
- **Manutenção:** app e dashboard não falam com o nó. Eles publicam o comando em `app/<ativo>/comando`; o hub valida, publica o estado **retido** em `consumer/<ativo>/manutencao` e passa a decidir `MANUTENCAO`. O nó assina esse tópico, então recebe o estado inclusive ao reconectar, e o hub o recupera do broker se reiniciar.
- **Celular como sensor:** a aba Sensor do app coleta o acelerômetro a ~100 Hz em janelas de 2 s e publica em `pdm/mobile/<id>/medicao/vibracao`, com os mesmos cálculos do `sensores.py`.

## Visão de desenvolvimento

![Visão de desenvolvimento](diagramas/svg/desenvolvimento.svg)

- São cinco componentes independentes em `apps/` (`publisher`, `broker`, `consumer`, `dashboard`, `mobile`). Nenhum importa código de outro.
- O acoplamento é só pelos **tópicos MQTT**:

  | Tópico | Quem publica | Quem assina |
  |---|---|---|
  | `pdm/<deviceId>/...` (eventos v1) | nó ESP32; app como sensor (`pdm/mobile/<id>/...`) | consumer |
  | `consumer/<ativo>/decisao` (retido) | consumer | dashboard, app |
  | `app/<ativo>/comando` | app, dashboard | consumer |
  | `consumer/<ativo>/manutencao` (retido) | consumer | nó do ativo, consumer (ao reiniciar) |

- O consumer tem a regra em `main.py` e a persistência em `db.py`; o esquema (`db/schema.sql`) é aplicado automaticamente na conexão.
- O **app mobile** (React Native/Expo) reaproveita o tópico e o payload de decisão do dashboard. O cálculo dos indicadores do celular (`sensor.ts`) replica o do `sensores.py`, e um teste confere que os dois dão os mesmos números.
- O broker aplica autenticação e ACL: cada componente só lê e escreve nos seus tópicos (ver [`contratos.md`](contratos.md)).

## Visão física

![Visão física](diagramas/svg/fisica.svg)

- O ESP32 roda no **Wokwi para VS Code**, na própria máquina, e alcança o broker local pelo gateway privado do Wokwi (`host.wokwi.internal:1883`). Alternativa: no site do Wokwi, o nó chega ao broker por um túnel **ngrok**.
- Broker, consumer, dashboard (Nginx) e TimescaleDB rodam em containers **Docker** na máquina local.
- O navegador carrega o dashboard por HTTP e recebe as decisões por MQTT sobre WebSocket.
- O **celular** roda o app (Expo Go ou APK) e se conecta ao mesmo WebSocket pela rede Wi-Fi local, usando o IP configurado no app. Na aba Sensor, o mesmo aparelho publica as medições do acelerômetro.
- O consumer grava o histórico no **TimescaleDB** (PostgreSQL, porta 5432). O banco guarda as medições por 1 ano, comprimidas após 7 dias.
- **Em produção**, o nó usa o Wi-Fi da planta para chegar a um hub local, com TLS em todos os enlaces.

---

Fontes dos diagramas em [`diagramas/`](diagramas/) (PlantUML, layout Smetana). Para regenerar: `plantuml -tsvg -o svg diagramas/*.puml` (ou `java -jar plantuml.jar ...`).
