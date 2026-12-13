// Isolated XIAO ESP32S3 Sense, with the supplied fixed-focus camera.
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <strings.h>
#include "esp_camera.h"
#include "esp_event.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_sntp.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs_flash.h"

namespace {
constexpr char tag[] = "vision";
struct Provision {
    char ssid[33], password[65], ntp[256], server[256], token[257], ca[4096];
} node{};
struct Capture {
    int width = 640, quality = 14, interval = 1000;
} settings;
std::atomic<bool> online{false};

bool provisioned() {
    nvs_handle_t config;
    if (nvs_open("aircheck", NVS_READONLY, &config) != ESP_OK) return false;
    auto read = [config](const char* key, auto& buffer) {
        size_t length = sizeof(buffer);
        return nvs_get_str(config, key, buffer, &length) == ESP_OK && length > 1;
    };
    bool valid = read("ssid", node.ssid) && read("password", node.password) &&
        read("server", node.server) && read("root_ca", node.ca) &&
        read("ntp_server", node.ntp) && read("token", node.token) &&
        strlen(node.token) >= 32 && !strncmp(node.server, "https://", 8);
    nvs_close(config);
    return valid;
}

void connection(void*, esp_event_base_t base, int32_t event, void*) {
    if (base == WIFI_EVENT && event == WIFI_EVENT_STA_DISCONNECTED) online = false;
    if (base == IP_EVENT && event == IP_EVENT_STA_GOT_IP) online = true;
}

void network() {
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_create_default_wifi_sta();
    wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&init));
    ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, connection, nullptr));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, connection, nullptr));
    wifi_config_t wifi{};
    memcpy(wifi.sta.ssid, node.ssid, sizeof(wifi.sta.ssid));
    memcpy(wifi.sta.password, node.password, sizeof(wifi.sta.password));
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &wifi));
    ESP_ERROR_CHECK(esp_wifi_start());
    esp_sntp_setoperatingmode(SNTP_OPMODE_POLL);
    esp_sntp_setservername(0, node.ntp);
    esp_sntp_init();
}

esp_err_t startCamera() {
    camera_config_t camera{};
    camera.pin_pwdn = camera.pin_reset = -1;
    camera.pin_sccb_sda = 40;
    camera.pin_sccb_scl = 39;
    camera.pin_xclk = 10;
    camera.pin_pclk = 13;
    camera.pin_vsync = 38;
    camera.pin_href = 47;
    camera.pin_d0 = 15;
    camera.pin_d1 = 17;
    camera.pin_d2 = 18;
    camera.pin_d3 = 16;
    camera.pin_d4 = 14;
    camera.pin_d5 = 12;
    camera.pin_d6 = 11;
    camera.pin_d7 = 48;
    camera.xclk_freq_hz = 20000000;
    camera.ledc_channel = LEDC_CHANNEL_0;
    camera.ledc_timer = LEDC_TIMER_0;
    camera.pixel_format = PIXFORMAT_JPEG;
    camera.frame_size = settings.width == 320 ? FRAMESIZE_QVGA :
                        settings.width == 800 ? FRAMESIZE_SVGA : FRAMESIZE_VGA;
    camera.jpeg_quality = settings.quality;
    camera.fb_count = 2;
    camera.fb_location = CAMERA_FB_IN_PSRAM;
    camera.grab_mode = CAMERA_GRAB_LATEST;
    return esp_camera_init(&camera);
}

esp_err_t headers(esp_http_client_event_t* event) {
    if (event->event_id != HTTP_EVENT_ON_HEADER) return ESP_OK;
    auto& next = *static_cast<Capture*>(event->user_data);
    const char* key = event->header_key;
    const int value = atoi(event->header_value);
    if (!strcasecmp(key, "X-Camera-Width") && (value == 320 || value == 640 || value == 800))
        next.width = value;
    if (!strcasecmp(key, "X-Camera-Quality") && value >= 8 && value <= 35) next.quality = value;
    if (!strcasecmp(key, "X-Camera-Interval-Ms") && value >= 500 && value <= 5000) next.interval = value;
    return ESP_OK;
}

bool sendFrame(esp_http_client_handle_t client, camera_fb_t* frame) {
    // Driver timestamps are monotonic, in seconds + microseconds since boot.
    int64_t age = esp_timer_get_time() - frame->timestamp.tv_sec * 1000000LL - frame->timestamp.tv_usec;
    if (age < 0 || age > 2000000 || frame->format != PIXFORMAT_JPEG || frame->len > 512 * 1024)
        return false;
    struct timeval now{};
    gettimeofday(&now, nullptr);
    char stamp[24];
    const long long ms = (now.tv_sec * 1000000LL + now.tv_usec - age) / 1000LL;
    snprintf(stamp, sizeof(stamp), "%lld.%03d", ms / 1000, static_cast<int>(ms % 1000));
    if (esp_http_client_set_header(client, "X-Captured-At", stamp) != ESP_OK ||
        esp_http_client_set_post_field(client, reinterpret_cast<const char*>(frame->buf), frame->len) != ESP_OK)
        return false;
    auto error = esp_http_client_perform(client);
    int status = error == ESP_OK ? esp_http_client_get_status_code(client) : 0;
    if (status >= 200 && status < 300) return true;
    ESP_LOGW(tag, "Upload dropped HTTP=%d, %s", status, esp_err_to_name(error));
    return false;
}
} // namespace

extern "C" void app_main() {
    ESP_ERROR_CHECK(nvs_flash_init());
    if (!provisioned()) {
        ESP_LOGE(tag, "Missing private NVS settings, camera disabled");
        return;
    }
    network();
    char url[300];
    snprintf(url, sizeof(url), "%s/api/vision/frame", node.server);
    Capture next;
    esp_http_client_config_t http{};
    http.url = url;
    http.cert_pem = node.ca;
    http.method = HTTP_METHOD_POST;
    http.timeout_ms = 4000;
    http.disable_auto_redirect = true;
    http.event_handler = headers;
    http.user_data = &next;
    auto client = esp_http_client_init(&http);
    if (!client) return;
    ESP_ERROR_CHECK(esp_http_client_set_header(client, "Content-Type", "image/jpeg"));
    ESP_ERROR_CHECK(esp_http_client_set_header(client, "X-Camera-Token", node.token));
    bool running = false;
    int delay = 1000;
    while (true) {
        if (!online || time(nullptr) < 1700000000) {
            if (!online) esp_wifi_connect();
            vTaskDelay(pdMS_TO_TICKS(5000));
            continue;
        }
        if (!running) {
            if (startCamera() != ESP_OK) {
                ESP_LOGE(tag, "Camera initialization failed");
                vTaskDelay(pdMS_TO_TICKS(10000));
                continue;
            }
            running = true;
            vTaskDelay(pdMS_TO_TICKS(500));
        }
        int64_t start = esp_timer_get_time();
        next = settings;
        camera_fb_t* frame = esp_camera_fb_get();
        bool sent = frame && sendFrame(client, frame);
        if (frame) esp_camera_fb_return(frame);
        if (!frame || (sent && (settings.width != next.width || settings.quality != next.quality))) {
            esp_camera_deinit();
            running = false;
        }
        if (sent) {
            settings = next;
            delay = 1000;
            int elapsed = static_cast<int>((esp_timer_get_time() - start) / 1000);
            vTaskDelay(pdMS_TO_TICKS(std::max(10, settings.interval - elapsed)));
        } else {
            vTaskDelay(pdMS_TO_TICKS(delay));
            delay = std::min(delay * 2, 15000);
        }
    }
}
