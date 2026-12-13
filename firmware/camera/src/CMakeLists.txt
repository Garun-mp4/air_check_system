idf_component_register(SRCS "main.cpp" INCLUDE_DIRS "."
    REQUIRES esp_wifi esp_netif esp_http_client nvs_flash esp_timer lwip espressif__esp32-camera)
