# Predictive Maintenance IoT

Condition monitoring for rotating industrial machines. An ESP32 node (simulated in Wokwi) measures **vibration** and **temperature** and publishes events over MQTT. A local **edge hub** written in Python applies a stateful, time-windowed rule to classify each asset's health, shows it on a **web dashboard** and a **mobile app**, and stores the history in **TimescaleDB**.

Developed for the *Software para Computação Ubíqua* (Software for Ubiquitous Computing) course of the Software Engineering program, Institute of Informatics (INF), Universidade Federal de Goiás (UFG).

> Code comments, detailed docs and the user interface are in Portuguese.

## Architecture

```mermaid
flowchart LR
    node["ESP32 node<br/>MPU6050 + 2× DS18B20"]
    broker(["Mosquitto broker<br/>auth + ACL"])
    hub["Edge hub<br/>Python"]
    db[("TimescaleDB")]
    web["Web dashboard"]
    app["Mobile app<br/>React Native / Expo"]

    node -- events --> broker
    broker -- maintenance state --> node
    broker <--> hub
    hub --> db
    broker -- decisions --> web
    broker -- decisions --> app
    web -- commands --> broker
    app -- commands and phone sensor --> broker
```

Full 4+1 architecture views are in [`docs/arquitetura.md`](docs/arquitetura.md).

## Features

- **Health classification** over a 30 s sliding window, compared with a baseline learned per asset. A critical state needs high RMS vibration confirmed by kurtosis or temperature rise, so an isolated spike does not raise an alarm.
- **Context awareness:** diagnosis is suspended while the machine is off or under maintenance, and silent nodes are flagged.
- **Maintenance mode** triggered from the app or dashboard, signalled on the node's LED.
- **Phone as a vibration sensor**, using the same event contract as the ESP32.
- **Resilience:** store-and-forward buffer and last will on the node; the hub keeps deciding while the database is down.
- **Security:** per-client MQTT credentials and topic ACLs.

| State | Meaning |
|---|---|
| `NORMAL` | Within the baseline |
| `ATENCAO` | Warning: sustained degradation |
| `CRITICO` | Critical: confirmed degradation |
| `DADOS_INSUFICIENTES` | Still learning the baseline |
| `NAO_AVALIAVEL` | Machine is off |
| `SEM_COMUNICACAO` | No events for 15 s |
| `MANUTENCAO` | Under maintenance |

## Tech stack

MicroPython (ESP32, Wokwi) · Mosquitto 2 · Python 3.12 (paho-mqtt) · TimescaleDB · JavaScript, MQTT.js and Chart.js · React Native with Expo · Docker Compose · pytest, node:test and Jest · GitHub Actions

## Getting started

Requirements: Docker with Compose, VS Code with the Wokwi Simulator extension (free licence), Python 3 and an [ngrok](https://ngrok.com) account.

### 1. Configure the environment

```bash
cp .env.example .env
```

Set `NGROK_AUTHTOKEN` with [your ngrok token](https://dashboard.ngrok.com/get-started/your-authtoken). TCP tunnels on the free plan require a verified card on the account (no charge).

### 2. Start the containers

```bash
docker compose up -d --build
```

This starts the MQTT broker, the ngrok tunnel, TimescaleDB, the edge hub and the dashboard at http://localhost:8080.

### 3. Run the node on Wokwi

**Option A: Wokwi for VS Code (recommended).** The node reaches the local broker directly, without the tunnel.

```bash
python3 -m venv .venv && .venv/bin/pip install mpremote   # once
./apps/publisher/wokwi-vscode.sh                          # once: downloads the MicroPython firmware
```

In VS Code, run *Wokwi: Select Config File* (`apps/publisher/wokwi.toml`) and *Wokwi: Start Simulator*. Then run `./apps/publisher/wokwi-vscode.sh` again to upload and run the firmware.

**Option B: wokwi.com, through ngrok.**

1. Get the public address of the tunnel (it changes every time ngrok restarts):

   ```bash
   docker compose logs ngrok | grep -o 'tcp://[^ ]*'
   ```

2. In [`apps/publisher/main.py`](apps/publisher/main.py), set `USAR_GATEWAY_LOCAL = False` and put that host and port in `MQTT_HOST` and `MQTT_PORTA`.
3. Create an ESP32 MicroPython project on wokwi.com with `diagram.json`, `main.py`, `sensores.py` and `evento.py` from `apps/publisher/`.
4. Start the simulation and keep the browser tab visible.

In the simulator, move the MPU6050 acceleration sliders to control the vibration. The [demo script](docs/componentes.md#roteiro-de-demonstração) walks through the scenarios.

### Mobile app (optional)

```bash
cd apps/mobile && npm install --legacy-peer-deps && npx expo start
```

In the app's settings screen, enter the computer's LAN IP, port `9001` and the `mobile` user.

### Demo credentials

Fictitious credentials for local development only. See [`docs/contratos.md`](docs/contratos.md#acesso-ao-broker) for the permissions of each user.

| User | Password | Used by |
|---|---|---|
| `esp32-07` | `esp32123` | Sensor node |
| `consumer` | `consumer123` | Edge hub |
| `mobile` | `mobile123` | Mobile app |
| `admin` | `admin123` | Dashboard |

## Tests

```bash
./scripts/test-all.sh                # unit tests for all components
./scripts/test-all.sh --integracao   # plus integration tests with a real broker and database
```

Coverage and requirement traceability are described in [`docs/testes.md`](docs/testes.md).

## Project layout

| Folder | Contents |
|---|---|
| [`apps/publisher/`](apps/publisher/) | ESP32 firmware and Wokwi circuit |
| [`apps/broker/`](apps/broker/) | Mosquitto configuration and ACL |
| [`apps/consumer/`](apps/consumer/) | Edge hub: decision rule and persistence |
| [`apps/dashboard/`](apps/dashboard/) | Web dashboard |
| [`apps/mobile/`](apps/mobile/) | Mobile app |
| [`tests/`](tests/) | Python unit and integration tests |
| [`docs/`](docs/) | [Requirements](docs/requisitos.md), [architecture](docs/arquitetura.md), [contracts](docs/contratos.md), [components](docs/componentes.md), [testing](docs/testes.md) and [technical report](docs/RelatorioTecnico.pdf) |

## Limitations

This is a prototype:

- No TLS, so passwords travel in plain text.
- The dashboard connects with the `admin` credential.
- Vibration is synthesised in Wokwi from the accelerometer position.
- Hub state is kept in memory.

The full list is in [`docs/requisitos.md`](docs/requisitos.md#limitações-do-protótipo).
