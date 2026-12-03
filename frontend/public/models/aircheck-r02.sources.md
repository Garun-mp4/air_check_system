# AirCheck R02

Браузерная сборка `aircheck-r02.glb` создана из проверенной копии DXF 2018 в миллиметрах, экспортированной из `AirCheck-stage1-R02-review.dwg` в OpenCAD Studio. Для браузера перенесены монтажные положения, геометрия узлов, цвета и остекление. Пространство осталось правосторонним. Геометрия развёрнута на ось Y вверх и переведена в метры. Положения фрамуги, цепи и боковых ограничителей записаны в клипе `WindowTravel` от закрытого положения до 12°. Крыльчатки и монтажные корпуса экспортированы отдельными узлами.

Для повторного экспорта из корня репозитория запустить `scripts/export_aircheck_r02.py` с путями к проверенному DXF и промежуточному GLB. Для скрипта нужны Python, ezdxf и NumPy. После установки зависимостей фронтенда запустить `node frontend/scripts/compress-cad-glb.mjs <промежуточный.glb> frontend/public/models/aircheck-r02.glb`. Сжатие Meshopt сверяет геометрию после декодирования. DXF остаётся с CAD-исходниками.

## Источники и условия

- ESP32‑DevKitC из САПР‑001, адаптация CAD Ray / Adom Wiki. Геометрия платы в GLB сохраняет условия CC BY-SA 4.0. [Источник](https://wiki.adom.inc/adom/esp32-devkitc) · [Лицензия](https://creativecommons.org/licenses/by-sa/4.0/)
- SCD41 из САПР‑001, адаптация модели Adafruit семейства SCD4x, лицензия MIT. [Источник](https://github.com/adafruit/Adafruit_CAD_Parts/tree/main/5187%20SCD-40%20C02%20Sensor) · [Лицензия](licenses/Adafruit-SCD41-MIT.txt)
- SHT45 №5665, CAD Adafruit, CC BY-SA 3.0. [Источник](https://github.com/adafruit/Adafruit_CAD_Parts/tree/main/5665%20SHT45%20Sensor) · [Лицензия](licenses/Adafruit-SHT45-CC-BY-SA-3.0.txt)
- SPS30, заводская геометрия Sensirion. [Технический архив](https://sensirion.com/sps30)
- Привод и запор GEZE, вентиляторы и фильтр Systemair, шкаф Rittal и блок питания Mean Well представлены габаритными моделями R02. Крыльчатка и места для комплектующих схематические. [Привод GEZE](https://www.geze.com/en/products-solutions/building_automation/slimchain/p_34097) · [Systemair](https://shop.systemair.com/en-GB/pdf-detail/p100743) · [Rittal](https://www.rittal.com/pdf-creator/variant/ua-en/1453000) · [Mean Well](https://www.meanwell.com/Upload/PDF/HDR-60/HDR-60-SPEC.PDF)
