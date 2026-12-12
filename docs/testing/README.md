# Проверки реализации

Отчёты ниже фиксируют программные проверки конкретных версий. Проверки с моделью помещения относятся к программному контуру (SIL). Браузерный запуск в режиме `real` использует тестовое устройство и синтетические пакеты. Для HIL, стендовых и натурных измерений ведётся [отдельный план приёмки](hardware-acceptance.md).

[Проверка панели, стенда, ML и экспериментов, 12.12.2026](reports/aircheck-2026-12-12.md)

## Где находятся тесты

| Область | Набор |
|---|---|
| Сервер, роли, API, автоматика, компоненты и логика 3D | [Vitest](../../frontend/src), файлы `*.test.ts` |
| Физика, время, устройства, сеть и длительные сценарии симулятора | [Тесты 3D-симулятора](../../aircheck_simulator_3d/tests) и [legacy-симулятора](../../sensor-simulator) |
| Признаки, обучение, прогноз, временная выборка и откат модели | [Тесты ML](../../ml-service/tests) |
| Миграции, архив и конкурирующие записи PostgreSQL | [Тесты БД](../../tests/database), включая разгрузку десятиминутной очереди с повторами на фоне новых пакетов |
| Конфигурация, установка и C++-ядро ESP32 | [Инфраструктура](../../tests/infrastructure), [тесты прошивки](../../tests/firmware) и [проверки C++](../../firmware/esp32/tests) |
| Сервисы целиком, автоматика, переподключение, TLS и бэкап | [Compose E2E](../../tests/integration) |
| Вход, управление, подтверждение состояния в 3D, WebGL и ползунок фильтра | [Playwright](../../frontend/e2e), запуск через [изолированный стенд](browser-e2e.md) |
| ESP32, датчики, приводы, длительная работа и оценка ML на замерах | [Программа физической приёмки](hardware-acceptance.md) |

## Быстрый запуск для показа

Из корня проекта в PowerShell. Достаточно установленных зависимостей Python и frontend, Docker для этих команд не нужен.

```powershell
python -m pip install -r ml-service/requirements.txt -r aircheck_simulator_3d/requirements-test.txt
npm.cmd --prefix frontend ci

python -m pytest -v aircheck_simulator_3d/tests/test_physics_scenarios.py
npm.cmd --prefix frontend test -- --reporter=verbose src/server/telemetry-service.test.ts src/server/command-lifecycle.test.ts
python -m pytest -v ml-service/tests/test_modeling.py
```

Команда `python -m pytest -q -rs` проверяет основной Python-набор. PostgreSQL требует работающего Docker Engine, C++-проверки — `g++` или Docker с образом `gcc:14`. Для проверки генерации NVS задайте `AIRCHECK_IDF_PATH` и при необходимости `AIRCHECK_IDF_PYTHON`. Compose E2E включается отдельно переменной `AIRCHECK_RUN_COMPOSE_E2E=1`. Настройки запуска обоих браузерных режимов приведены в [инструкции Playwright](browser-e2e.md).

## Отчёты по этапам

Milestones завершались последовательно с проверками перед переходом к следующему:

- [M1: команды](reports/m1-command-lifecycle.md)
- [M2: наружный воздух](reports/m2-outdoor-policy.md)
- [M3: актуальность прогнозов](reports/m3-prediction-provenance.md)
- [M4: браузерные проверки](reports/m4-browser-e2e.md)
- [M5: управление моделью](reports/m5-model-management.md)
- [M6: архив и CSV](reports/m6-long-term-history.md)
- [M7: события и Telegram](reports/m7-notifications.md)

## Реальный браузер

Обязательный браузерный набор и CI описаны в [browser-e2e.md](browser-e2e.md). Запуск: `python tests/browser/run.py` после production build, из окружения с установленными Python-зависимостями. Рабочая база не используется.
