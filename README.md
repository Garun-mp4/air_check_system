# AirCheck

[Руководство и эксперименты ВКР](docs/aircheck-workflows.md) · [Интерфейс](DESIGN.md) · [Проверка прогноза](docs/ml-management.md)

[Рабочие материалы ВКР](docs/вкр-материалы.md) связывают текущую конфигурацию, диаграммы, чертежи и испытания.

Основная ESP32 управляет четырьмя датчиками воздуха и исполнительными каналами. Отдельная [необязательная камера ESP32-S3](docs/camera.md) передаёт JPEG локальному детектору. Роли устройства/сервера, GPIO и ограничения — [single-controller.md](docs/single-controller.md). Установка real/simulation, обновление схемы и резервное восстановление — [installation-and-recovery.md](docs/installation-and-recovery.md); состояние приёмки — [implementation-one-esp32.md](docs/implementation-one-esp32.md).

AirCheck — локальная панель управления качеством воздуха для одной комнаты. Система принимает показания отдельного симулятора либо одной ESP32, сохраняет их в PostgreSQL, строит прогноз CO₂ на 15 или 20 минут, предлагает действие и управляет климатическим контуром помещения.

Проект рассчитан на одного владельца локальной установки, поэтому frontend является операционной панелью управления, а не коммерческим landing page. На экране доступны реальные показания, состояние вытяжки и притока, состояние окна, автоматический режим, ручные команды и история.

## Возможности

- текущие indoor/outdoor показатели: CO₂, температура, влажность и PM2.5;
- прогноз CO₂ на 15 или 20 минут через Python/scikit-learn ML-сервис с проверкой источника, качества и горизонта модели;
- rule-based рекомендация по проветриванию;
- отдельное состояние вытяжки и притока;
- одновременный запуск вытяжки и притока одной автоматической batch-командой;
- ручное включение/выключение вытяжки и притока из панели;
- окно с режимами «Авто», «Открыть» и «Закрыть»;
- защита от немедленного вмешательства автоматики после ручной команды окна;
- очередь команд с различием между желаемым и подтверждённым состоянием;
- polling simulator, который использует тот же контракт команд, что и ESP32;
- постоянный браузерный 3D-стенд, показывающий подтверждённое состояние оборудования в real и отдельную Python-симуляцию в simulation;
- полноэкранный 3D с видимой кнопкой «Свернуть стенд», выходом по Esc и сохранением камеры, слоя и выбранного устройства; управление доступно через панель «Устройства»;
- независимая диагностика датчиков, контроллера и механизмов, собственное время каждого канала и неизвестное положение при отсутствии обратной связи;
- прошивка ESP-IDF/FreeRTOS с локальными ограничениями, NVS-политикой, необязательным SD-журналом и допуском компактной модели;
- вход по email/паролю с ролями «гость», «пользователь», «оператор» и единственным владельцем установки;
- единое меню аккаунта для панели и 3D-стенда, личный кабинет со сменой имени и пароля;
- отдельная панель настроек с техническими сведениями и правилами автоматики;
- ручное обновление показаний прямо в карточке «Воздух в комнате» с отметкой времени последней синхронизации;
- фото-контексты «Внутри комнаты» и «Снаружи» с переходом к соответствующей группе датчиков;
- интерактивные графики CO₂ и температуры за 30 минут, 1 час, 6 часов или 24 часа на Apache ECharts: tooltip по временной оси, crosshair, адаптивная отрисовка и пороговые линии CO₂;
- панорамирование графика и нижнего диапазона, Ctrl + колесо, pinch-to-zoom и кнопки просмотра/масштаба для клавиатуры и touch-устройств;
- компактная история состояния окна в карточке управления вместо отдельной непонятной полосы;
- loading, empty, error и waiting-for-device состояния;
- mobile-first интерфейс на React, соответствующий `DESIGN-cal.md`.

## Архитектура

```text
Браузер: React dashboard + Three.js 3D-стенд
        │ same-origin API / SSE, вход и проверка прав
        ▼
Next.js server — AirCheck UI и REST-контракт
        │                            ▲
        ├─ measurements ─────────────┤ Python Simulation Core
        ├─ очередь команд ──────────►│ Device Layer / виртуальная ESP32
        ├─ actual state / ACK ◄──────┤ telemetry / прогноз
        ▼                            │
 PostgreSQL 16 ◄──► Python ML service
 measurements       scikit-learn
 predictions        train / predict
 recommendations
 actuator_states
 actuator_commands
```

### Стек

- TypeScript 5 + Next.js 15 server runtime;
- React 19 + TypeScript + React Three Fiber / Three.js;
- Better Auth, PostgreSQL sessions and explicit server-side AirCheck permissions;
- Python headless simulator, shared by REST telemetry and browser SSE snapshots;
- PostgreSQL 16;
- Python 3.12 + scikit-learn;
- simulator на Python с `urllib`, без отдельного формата данных;
- Docker Compose для локального запуска;
- CSS tokens/components из `DESIGN-cal.md`.

Изменения стека, формата интерфейса и климатического контура зафиксированы в [поправке к стеку](docs/ТЗ-поправка-01-стек.md), [поправке про AirCheck-панель](docs/ТЗ-поправка-02-aircheck-panel.md) и [поправке про климатический контур](docs/ТЗ-поправка-03-climate-control.md).

Аудит визуальных признаков AI-slop и принятые решения по интерфейсу собраны в [docs/ai-slop-audit.md](docs/ai-slop-audit.md).

## Быстрый запуск через Docker

Требуется Docker Desktop с работающим Docker Engine.

```powershell
Copy-Item .env.example .env
```

Перед запуском задайте в `.env` три случайных значения не короче 32 символов: `DEVICE_API_TOKEN`, `SIMULATOR_INTERNAL_TOKEN` и `BETTER_AUTH_SECRET`. Например, создайте их командой `openssl rand -hex 32` и вставьте результат в соответствующее поле. Не используйте один токен для разных назначений и не отправляйте `.env` в Git.

```powershell
docker compose stop simulator
docker compose up --build -d
```

Проверить состояние контейнеров:

```powershell
docker compose ps
curl.exe http://localhost:3000/healthz
curl.exe http://localhost:8000/healthz
```

Ожидается `postgres ... healthy`, а backend и ML-service должны иметь статус `Up`.

Откройте основной интерфейс по HTTPS: `https://aircheck.home.arpa`, вкладка цифрового двойника — `https://aircheck.home.arpa/simulator`. Для локального просмотра API-здоровья доступен только с этого компьютера адрес `http://localhost:3000/healthz`; прямого LAN-доступа к Next.js, Python simulator, PostgreSQL и ML-service нет.

Для первого запуска создайте владельца с интерактивным вводом пароля:

```powershell
docker compose exec backend npm run owner -- bootstrap
```

Если PostgreSQL volume уже существовал до добавления входа, примените идемпотентную миграцию ролей и таблиц авторизации один раз:

```powershell
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/005_auth.sql'
```

На клиентских компьютерах в локальной сети нужно настроить имя `aircheck.home.arpa` на IP компьютера с AirCheck и добавить локальный корневой сертификат Caddy в доверенные корневые центры сертификации. Инструкции по HTTPS, ролям и обновлению существующей базы — в [руководстве по веб-симулятору](docs/web-simulator.md).

### Заполнение истории и обучение модели

Откройте «Настройки → Модель CO₂», выберите источник установки и нажмите «Проверить данные». Владелец запускает обучение и после просмотра метрик отдельно активирует подходящего кандидата. Для настоящего устройства нужны данные real. Синтетическую историю можно создать только на тестовой установке simulation.

```powershell
docker compose --profile demo run --rm simulator --mode backfill --points 480 --interval 30 --scenario normal
```

Сравнивайте MAE и RMSE модели с прогнозом сохранения текущего CO₂ на одних и тех же парах. Результат проверки на учебной выборке и точность последующих прогнозов выводятся отдельно. Сведения о запуске и протоколах находятся в [руководстве](docs/aircheck-workflows.md).

### Хранение данных

Схема 018 добавляет профили на каждый источник и узел, контекст в измерениях, оценки численности и расчётные серии. [Порядок восьми исследований и формулы](docs/room-research.md) · [3D-камера](docs/stand-vision.md) · [сравнение моделей](docs/ml.md) · [план и проверки](docs/aircheck-research-plan.md).

Миграции 016 и 017 добавляют оценку прогнозов, расчётные профили помещения и протоколы экспериментов. Перед очисткой сырых данных сохраняются суточные агрегаты ошибок. Протоколы хранятся отдельно до явного удаления администратором базы.

Backend автоматически удаляет записи старше 24 часов каждые 15 минут. Очистка выполняется одной транзакцией PostgreSQL и затрагивает сырые измерения, прогнозы, рекомендации и уже выполненные команды управления. Текущие состояния исполнительных устройств и команды со статусом `pending` сохраняются, чтобы локальный узел не потерял ожидающую выполнения команду. Сохранённая ML-модель не находится в таблицах и не удаляется: она хранится в отдельном Docker volume `ml-model`.

Периодическая очистка не зависит от количества точек, возвращаемых API. Для полного 24-часового графика при интервале simulator 30 секунд лимит истории увеличен до 5000 точек.

### Варианты симулятора

3D-стенд доступен во вкладке веб-панели `/simulator`. Python headless simulator запускается вместе со стандартным веб-стеком и передаёт браузеру состояние через внутренний API/SSE. Старый REST-only simulator оставлен отдельным профилем `demo`.

Для веб-сцены и общей физической модели запустите headless-симулятор:

```powershell
docker compose stop simulator
docker compose up --build -d web-simulator
docker compose logs -f web-simulator
```

Откройте панель по `https://aircheck.home.arpa`, затем вкладку «3D-стенд» или прямой адрес `https://aircheck.home.arpa/simulator`. Headless-процесс отправляет telemetry через существующий REST-контракт, получает команды, исполняет их в Device Layer и подтверждает фактическое состояние.

Старый `sensor-simulator` сохранён для резервного REST-only режима и заполнения истории. Для непрерывной работы без 3D-сцены запустите его:

```powershell
docker compose --profile demo up -d simulator
docker compose logs -f simulator
```

Он каждые 30 секунд:

1. получает ожидающие команды для `room-01`;
2. применяет их к своим состояниям вытяжки, притока и окна;
3. отправляет measurement;
4. отправляет подтверждённое control state обратно на сервер.

Для одного `DEVICE_ID` запускайте только один источник одновременно: web-вариант или старый резервный simulator. Общая блокировка не позволит двум процессам отправлять данные одного узла.

Остановка demo-контейнера:

```powershell
docker compose stop simulator
```

Перед переключением на другой источник остановите первый:

```powershell
docker compose stop simulator
docker compose stop web-simulator
```

Полная остановка стека:

```powershell
docker compose --profile demo down
```

Команда `down` удаляет контейнеры и сеть, но не удаляет именованные volumes PostgreSQL и ML-модели.

Подробное описание браузерной сцены, управления камерой, Device Layer, ролей, machine token и переключения demo-профилей: [docs/web-simulator.md](docs/web-simulator.md).

## Бизнес-логика климатического контура

Сервер различает два состояния:

- `reported` — последнее состояние, которое подтвердил simulator/ESP32;
- `desired` — состояние, которое сервер попросил установить.

Если они отличаются, панель показывает ожидание устройства. Команда считается выполненной только после `POST /api/v1/controls/state` с соответствующим `applied_command_ids` и совпадающим фактическим boolean-состоянием. Если устройство сообщает несовпадение, команда остаётся pending и будет повторно предложена узлу.

### Вытяжка и приток

Вытяжка и приток являются независимыми каналами. Каждый можно включить или выключить вручную. Они не блокируют друг друга и могут работать одновременно: это штатный режим проветривания, в котором старый воздух выводится, а новый подаётся через фильтр.

Ручное включение канала считается явным намерением оператора и не отменяется нормальным измерением. Автоматика выключает канал после восстановления показателей только если его последняя команда включения была автоматической.

### Автоматическое окно

Режим окна по умолчанию — `auto`.

- Если текущий CO₂ или прогноз на 15 минут достигает критического порога, автоматика создаёт одну batch-группу из трёх команд: открыть окно, включить вытяжку, включить приток.
- Если окно уже открыто и CO₂ выше комфортного порога, оба воздушных канала поддерживают проветривание.
- Если CO₂ и прогноз вернулись ниже комфортного порога и прошло минимальное время проветривания из настроек (по умолчанию 5 минут), автоматика создаёт batch-группу на закрытие окна и выключение обоих каналов.
- Ручная команда «Открыть» или «Закрыть» переводит окно в `manual` на выбранную в настройках длительность (15, 30 или 60 минут; по умолчанию 30). В этот период автоматика не перетирает решение пользователя.
- Кнопка «Авто» снимает ручную блокировку; дальнейшее решение принимает следующий цикл измерения.
- Если устройство недоступно, команда остаётся `pending`, а интерфейс явно показывает ожидание. Сервер не сообщает «выполнено» заранее.

Пороговые значения и длительности впервые записываются в настройки узла из `.env`, а затем редактируются оператором в панели «Настройки». Переменные `CO2_NORMAL_THRESHOLD`, `CO2_CRITICAL_THRESHOLD`, `PM25_GOOD_LIMIT`, `PM25_ELEVATED_LIMIT`, `WINDOW_MANUAL_OVERRIDE_MINUTES`, `AUTO_VENTILATION_MINIMUM_MINUTES`, `AUTOMATION_ENABLED`, `AUTO_WINDOW_ENABLED` и `ALERTS_ENABLED` используются как безопасные значения по умолчанию для нового узла.

## REST API

Все route handlers находятся в `frontend/src/app/api/v1`.

### Показания

`POST /api/v1/measurements` принимает legacy-пакеты симуляции. Реальная ESP32 использует `POST /api/v1/telemetry`, `schema_version=2`, с независимыми датчиками и обратной связью; [контракт v2](docs/telemetry-v2.md). Пример legacy-пакета:

```json
{
  "timestamp": "2026-09-06T10:00:00Z",
  "indoor": {
    "co2": 720,
    "temperature": 23.4,
    "humidity": 45,
    "pm25": 5.2
  },
  "outdoor": {
    "temperature": 18,
    "humidity": 60,
    "pm25": 8
  },
  "window_open": false
}
```

`GET /api/v1/measurements/latest` возвращает последнее измерение, прогноз и рекомендацию.

`GET /api/v1/measurements/history?from=&to=&limit=` возвращает исторический ряд в порядке времени. `limit` — от 1 до 5000. Рабочие периоды панели: 30 минут, 1 час, 6 часов и 24 часа.

`GET /api/v1/prediction/latest` и `GET /api/v1/recommendation` возвращают последние ML-прогноз и рекомендацию.

### Управление

`GET /api/v1/controls?device_id=room-01` возвращает фактическое и желаемое состояние:

```json
{
  "data": {
    "device_id": "room-01",
    "connection": {
      "status": "online",
      "last_seen_at": "2026-09-06T10:00:00Z"
    },
    "reported": {
      "exhaust_on": false,
      "intake_on": false,
      "window_open": false
    },
    "desired": {
      "exhaust_on": true,
      "intake_on": true,
      "window_open": true
    },
    "window": {
      "mode": "auto",
      "override_until": null,
      "open_since": null
    },
    "automation": {
      "enabled": true,
      "status": "waiting_for_device",
      "message": "Команда ожидает подтверждения локального узла."
    },
    "pending_commands": 3,
    "last_command": null,
    "updated_at": "2026-09-06T10:00:00Z"
  }
}
```

`POST /api/v1/controls/commands` — ручная команда из приложения:

```json
{"device_id":"room-01","target":"exhaust","action":"on"}
```

Допустимые значения:

- `target=exhaust`, `action=on|off`;
- `target=intake`, `action=on|off`;
- `target=window`, `action=open|close|auto`.

Для новой команды сервер возвращает `202 Accepted`. Для `window:auto`, если команда устройству не нужна, возвращается `200`. Ответ содержит созданные команды и актуальный control status.

`POST /api/v1/controls/ventilation` — единая ручная команда для вытяжки и притока:

```json
{"device_id":"room-01","action":"on"}
```

Допустимые значения `action`: `on` или `off`. Сервер создаёт команды для `exhaust` и `intake` в одной транзакции с общим `batch_id`, поэтому simulator и будущая ESP32 получают тот же контракт отдельных исполнительных каналов, а оператор управляет ими одной кнопкой.

`GET /api/v1/controls/commands?device_id=room-01&limit=20` — очередь pending-команд для simulator/ESP32.

`POST /api/v1/controls/state` — подтверждение от устройства:

```json
{
  "device_id": "room-01",
  "timestamp": "2026-09-06T10:00:00Z",
  "exhaust_on": true,
  "intake_on": true,
  "window_open": true,
  "applied_command_ids": [101, 102, 103]
}
```

Валидация всех входных payload единообразна. Ошибки имеют форму:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Проверьте данные запроса",
    "fields": [{"field": "target", "message": "..."}]
  }
}
```

Полная таблица API находится в [docs/api.md](docs/api.md).

## Интерфейс

Главный экран панели состоит из рабочих секций:

1. **Панель** — текущий CO₂, 15-минутный прогноз, рекомендация и состояние локального узла.
2. **Управление** — вытяжка, приток, окно и состояние команд.
3. **Сенсоры** — пространственно разделённые показатели внутри комнаты и снаружи, фото-контексты с плавным переходом в поверхность интерфейса, компактное сравнение разниц, PM2.5-шкалы и текущее окно.
4. **История** — реальные интерактивные графики из PostgreSQL; окно отображается рядом с командами управления, где его состояние имеет практический контекст.

Техническая информация не занимает место рядом с текущими показаниями: источник, PostgreSQL, модель прогноза и API-контракт открываются через кнопку **Настройки** в шапке. Внутри доступны вкладки «Автоматика», «Пороги и сигналы» и последняя вкладка «Технические сведения». Первые две действительно меняют постоянные правила узла, а техническая вкладка остаётся диагностическим разделом без управляющих действий; разовые команды остаются на вкладке «Управление».

В «Автоматике» можно включить или отключить автоматическое управление, разрешить автоматическое окно, выбрать длительность ручного режима и задать минимальное время проветривания. В «Порогах и сигналах» редактируются границы CO₂ и PM2.5; кнопка «Восстановить рекомендуемые значения» возвращает безопасный профиль интерфейса и автоматики, а «Отменить» отменяет только текущие несохранённые изменения.

Дизайн использует только токены `DESIGN-cal.md`: белый canvas, `surface-card`/`surface-soft`, near-black primary, Inter для UI, Cal Sans substitute для display, 8/12/16px radius hierarchy, 4px spacing grid и hairline borders. Состояния используют semantic success/warning/error, а не декоративные цвета.

Responsive behavior:

- до 768px горизонтальная навигация заменяется мобильным меню;
- карточки климатического контура и графики складываются в одну колонку;
- режимы окна остаются крупными tappable controls;
- на графике одним пальцем можно перемещать временной диапазон, двумя пальцами — менять масштаб; кнопки «‹», «›», «+», «−» и «Сбросить» повторяют жесты;
- обычная прокрутка страницы не перехватывается вне области графика, а обычное колесо мыши не меняет масштаб без Ctrl;
- на desktop настройки доступны из шапки, а главный экран оставляет всё пространство текущим показаниям и действиям;
- горизонтального скролла для рабочих блоков нет.

## Переменные окружения

Основные значения находятся в [.env.example](.env.example):

| Переменная | Назначение | По умолчанию |
|---|---|---:|
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | PostgreSQL | `air_quality` / `air_quality` / `air_quality_dev` |
| `DATABASE_URL` | локальное подключение TypeScript server | `postgres://...localhost...` |
| `PORT` | порт Next.js | `3000` |
| `ML_SERVICE_URL` | адрес Python ML-сервиса | `http://localhost:8000` |
| `HISTORY_LIMIT` | максимум истории API | `5000` |
| `ML_HISTORY_LIMIT` | история для признаков ML | `200` |
| `DATA_RETENTION_HOURS` | срок хранения измерений и производных записей | `24` |
| `CO2_NORMAL_THRESHOLD` | верхняя граница комфортной зоны | `800` |
| `CO2_CRITICAL_THRESHOLD` | порог автоматического проветривания | `1000` |
| `PM25_GOOD_LIMIT` | верхняя граница нормальной зоны PM2.5 | `15` |
| `PM25_ELEVATED_LIMIT` | граница повышенной зоны PM2.5 | `35` |
| `DEVICE_ID` | идентификатор комнаты/узла | `room-01` |
| `DEVICE_HEARTBEAT_TIMEOUT_MS` | время до статуса stale | `90000` |
| `WINDOW_MANUAL_OVERRIDE_MINUTES` | длительность ручной блокировки окна | `30` |
| `AUTO_VENTILATION_MINIMUM_MINUTES` | минимальное автоматическое проветривание | `5` |
| `AUTOMATION_ENABLED` | включить автоматическое управление | `true` |
| `AUTO_WINDOW_ENABLED` | разрешить автоматике открывать окно | `true` |
| `ALERTS_ENABLED` | показывать рекомендации по превышению порогов | `true` |
| `SIMULATOR_MODE` | `live` или `backfill` | `live` |
| `SIMULATOR_INTERVAL_SECONDS` | период live-цикла | `30` |
| `WEB_SIMULATOR_INTERVAL_SECONDS` | период телеметрии 3D web-симулятора | `5` |
| `SCENARIO` | профиль синтетических данных | `normal` |
| `INITIAL_CO2` | начальный CO₂ simulator | `650` |

Дополнительные retry/backfill параметры также описаны в `.env.example`.

## Локальная разработка без Docker

Установить Node.js 22+, npm, Python 3.12+ и запустить PostgreSQL/ML-service отдельно.

```powershell
Copy-Item .env.example .env
cd frontend
npm install
npm run dev
```

Production-проверка frontend/backend:

```powershell
cd frontend
npm run typecheck
npm test
npm run build
```

Python-проверка:

```powershell
cd ..
python -m pytest aircheck_simulator_3d/tests ml-service/tests sensor-simulator -q
```

Standalone frontend image собирается через `frontend/Dockerfile`. В production Next.js работает как единый standalone server: React UI и REST API доступны на порту 3000.

## Тестирование

Тесты покрывают:

- валидацию ESP32 measurement payload;
- временные признаки и отсутствие утечки будущих измерений в ML;
- нормальный, критический и прогнозируемый рост CO₂;
- рекомендации при закрытом и открытом окне;
- сохранение и сортировку данных;
- реальный ML response и отказ от фиктивного прогноза;
- очередь трёх одновременных control-команд;
- подтверждение фактического состояния от устройства;
- запрет автоматики перетирать ручной режим окна;
- математика viewport графика: ограничение диапазона, zoom вокруг точки, pan с границами ряда;
- компактная сводка переходов состояния окна при данных, пришедших не по порядку;
- simulator payload, сценарии роста/снижения CO₂, retry и live stop.

Команды проверки:

```powershell
python -m pip install -r aircheck_simulator_3d/requirements-test.txt -r ml-service/requirements.txt
cd frontend
npm run typecheck
npm test
npm run build
cd ..
python -m pytest aircheck_simulator_3d/tests ml-service/tests sensor-simulator -q
docker compose config --quiet
```

## Миграции PostgreSQL

- `database/migrations/001_init.sql` — measurements, predictions, recommendations;
- `database/migrations/002_controls.sql` — actuator states и очередь команд;
- `database/migrations/003_retention_indexes.sql` — индексы для периодической очистки.
- `database/migrations/004_node_settings.sql` — постоянные настройки автоматики и порогов для узла;
- `database/migrations/005_auth.sql` — Better Auth, роли AirCheck и аудит изменения прав.

Для чистого PostgreSQL Compose применяет все миграции при первом создании volume. Если volume уже существовал до добавления миграций, примените отсутствующие файлы один раз вручную; для входа и ролей также примените `005_auth.sql`:

```powershell
docker compose exec -T postgres psql -U air_quality -d air_quality -f /docker-entrypoint-initdb.d/002_controls.sql
docker compose exec -T postgres psql -U air_quality -d air_quality -f /docker-entrypoint-initdb.d/003_retention_indexes.sql
docker compose exec -T postgres psql -U air_quality -d air_quality -f /docker-entrypoint-initdb.d/004_node_settings.sql
```

Команда идемпотентна благодаря `IF NOT EXISTS`.

## Структура проекта

```text
database/migrations/                 PostgreSQL schema and controls migration
frontend/src/app/api/v1              Next.js REST route handlers
frontend/src/components              React dashboard, control panel and charts
frontend/src/lib/client-api.ts       typed browser API client
frontend/src/server                  validation, repository, ML, rules, controls
frontend/public/aircheck-logo.svg    AirCheck SVG logo
ml-service                            training and prediction service
sensor-simulator                      ESP32-compatible data/control simulator
docs/api.md                           REST contract
docs/ml.md                            ML pipeline notes
docs/ТЗ-поправка-*.md                 project amendments
```

## Ограничения до аппаратной приёмки

- физическая ESP32 и реальные датчики ещё не подключены;
- симулятор и ESP32 используют общий v2-контракт телеметрии и команд, но их данные и исполнение изолированы по режиму установки;
- веб-действия защищены сессией и ролями, устройство — отдельным токеном; для реальной установки обязательны независимые секреты и проверка HTTPS-сертификата;
- внешний фильтр, моторы и механизм окна физически не управляются до подключения устройства;
- неподтверждённые команды имеют срок действия, отмену и состояние ошибки; установка GPIO сама по себе не считается выполнением;
- сборки и программные сценарии не заменяют проверку проводки, питания, датчиков, приводов, SRAM и задержек на плате;
- обучение и оценка качества на настоящих измерениях остаются после подключения оборудования; синтетические тестовые данные не подтверждают реальное качество прогноза.
