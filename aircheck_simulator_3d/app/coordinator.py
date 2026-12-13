from __future__ import annotations

import logging
import uuid
import math
import queue
import threading
import time
from concurrent.futures import Future
from dataclasses import asdict, replace
from datetime import datetime, timezone
from typing import Any

from aircheck_simulator_3d.app.automatic_demo import AutomaticDemoController
from aircheck_simulator_3d.app.config import AppConfig
from aircheck_simulator_3d.app.developer_controls import DeveloperControls
from aircheck_simulator_3d.app.scenarios import ScenarioController
from aircheck_simulator_3d.app.scene_reference import scene_reference
from aircheck_simulator_3d.devices.command_executor import DeviceCommandExecutor
from aircheck_simulator_3d.devices.device_layer import DeviceLayer
from aircheck_simulator_3d.networking.contracts import ControlStateReport, MeasurementPayload
from aircheck_simulator_3d.networking.telemetry import TelemetryBuilder
from aircheck_simulator_3d.networking.workers import (
    AcknowledgementAccepted,
    BackendStatusUpdate,
    CommandReceived,
    NetworkIntegration,
    TelemetryAccepted,
)
from aircheck_simulator_3d.simulation.engine import SimulationEngine
from aircheck_simulator_3d.simulation.factory import create_initial_state
from aircheck_simulator_3d.simulation.virtual_sensors import SensorReadingUnavailable, read_sensor_value


LOGGER = logging.getLogger("aircheck.simulator.coordinator")


class SimulationCoordinator:
    """Presentation-independent owner of the simulation, devices and backend lifecycle."""

    def __init__(
        self,
        config: AppConfig,
        network: NetworkIntegration | None = None,
        *,
        devices: DeviceLayer | None = None,
        simulation: SimulationEngine | None = None,
    ) -> None:
        self.config = config
        if devices is None or simulation is None:
            state = create_initial_state(config)
            devices = devices or DeviceLayer(state, config.devices)
            simulation = simulation or SimulationEngine(state, devices, config.physics, config.scene)
        self.devices = devices
        self.simulation = simulation
        self._owns_network = network is None
        self._started_network = False
        self.network = network or NetworkIntegration(config.backend, config.devices.device_id)
        self.command_executor = DeviceCommandExecutor(self.devices)
        self.scenarios = ScenarioController(config, self.simulation, self.devices, self.network)
        self.developer = DeveloperControls(config, self.simulation, self.devices)
        self.demo = AutomaticDemoController(config.demo)
        self.backend_online = False
        self.backend_message: str | None = None
        self.forecast: dict[str, Any] | None = None
        self.last_telemetry_at: str | None = None
        self._next_telemetry_at = time.monotonic()
        self._telemetry = TelemetryBuilder(config.devices.device_id)
        self._last_demo_status = self.demo.status
        self._actions: queue.Queue[tuple[str, dict[str, Any], Future[dict[str, Any]]]] = queue.Queue()
        self._state_lock = threading.RLock()
        self._experiment_end = 0.0
        self._recover_at = 0.0
        self._experiment_id = ''
        self._revision = 0
        self._run_id = uuid.uuid4().hex
        self._stopping = threading.Event()
        self._thread: threading.Thread | None = None
        self._closed = False

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def start(self) -> None:
        if self._closed:
            raise RuntimeError("simulation coordinator is closed")
        if self.running:
            return
        self.network.start()
        self._started_network = True
        self._stopping.clear()
        self._thread = threading.Thread(
            target=self._run,
            name="aircheck-headless-simulation",
            daemon=True,
        )
        self._thread.start()
        LOGGER.info("Headless simulation started for device %s", self.config.devices.device_id)

    def close(self, *, close_network: bool | None = None) -> None:
        if self._closed:
            return
        self._closed = True
        self._stopping.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)
            if self._thread.is_alive():
                LOGGER.error("simulation thread did not stop within two seconds")
        if close_network is None:
            close_network = self._owns_network or self._started_network
        if close_network:
            self.network.close()
        while True:
            try:
                _, _, future = self._actions.get_nowait()
            except queue.Empty:
                break
            if not future.done():
                future.set_exception(RuntimeError("simulation coordinator is shutting down"))
        LOGGER.info("Headless simulation stopped")

    def dispatch(self, action: str, payload: dict[str, Any]) -> Future[dict[str, Any]]:
        if self._closed or not self.running:
            raise RuntimeError("simulation coordinator is not running")
        future: Future[dict[str, Any]] = Future()
        self._actions.put((action, payload, future))
        return future

    def execute_local(self, action: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        """Execute a presentation-host action on its existing simulation thread."""
        with self._state_lock:
            return self._execute_action(action, payload or {})

    def snapshot(self) -> tuple[int, dict[str, Any]]:
        with self._state_lock:
            state = self.simulation.state
            sensors: list[dict[str, Any]] = []
            for sensor in state.sensors:
                readings: dict[str, float | None] = {}
                for measure in sensor.measurements:
                    try:
                        readings[measure] = read_sensor_value(state, sensor.zone, measure)
                    except SensorReadingUnavailable:
                        readings[measure] = None
                sensors.append(
                    {
                        "id": sensor.sensor_id,
                        "model": sensor.model,
                        "zone": sensor.zone,
                        "interface": sensor.interface,
                        "measurements": list(sensor.measurements),
                        "online": sensor.online,
                        "readings": readings,
                    }
                )
            window = state.window
            intake = state.ventilation.intake
            exhaust = state.ventilation.exhaust
            forecast = self.forecast
            demo = self._last_demo_status
            result = {
                "schema_version": 1,
                "revision": self._revision,
                "run_id": self._run_id,
                "device_id": state.controller.device_id,
                "timestamp": state.simulated_at.isoformat().replace("+00:00", "Z"),
                "simulation": {
                    "elapsed_seconds": state.elapsed_seconds,
                    "speed": state.simulation_speed,
                    "fixed_step_seconds": state.fixed_step_seconds,
                    "occupancy": state.environment.occupancy,
                    "scenario": self.scenarios.active_scenario,
                    "scenarios": [
                        {"id": preset.scenario_id, "title": preset.title}
                        for preset in self.scenarios.scenarios
                    ],
                    "developer_values": self.developer.values(),
                    "developer_parameters": {
                        name: {
                            "minimum": parameter.minimum,
                            "maximum": parameter.maximum,
                            "step": parameter.step,
                            "integral": parameter.integral,
                        }
                        for name, parameter in self.config.demo.developer_parameters.items()
                    },
                    "supported_speeds": [0.0, *self.simulation.supported_speeds],
                    **scene_reference(self.config),
                    "room_volume_m3": state.room_volume_m3,
                    "experiment_id": self._experiment_id,
                },
                "indoor": self._air_mapping(state.indoor),
                "outdoor": self._air_mapping(state.outdoor),
                "sensors": sensors,
                "window": {
                    "target_position_percent": window.target_position_percent,
                    "actual_position_percent": window.actual_position_percent,
                    "motor_state": window.motor_state.value,
                    "reed_switch": window.reed_switch,
                    "open_limit_switch": window.open_limit_switch,
                    "close_limit_switch": window.close_limit_switch,
                },
                "ventilation": {
                    "intake": self._fan_mapping(intake),
                    "exhaust": self._fan_mapping(exhaust),
                    "filter_enabled": state.ventilation.filter_enabled,
                    "filter_efficiency": state.ventilation.filter_efficiency,
                },
                "airflow": asdict(state.airflow),
                "energy": asdict(state.energy),
                "backend": {
                    "online": self.backend_online,
                    "message": self.backend_message,
                    "last_telemetry_at": self.last_telemetry_at,
                    "pending_commands": self.command_executor.pending_count,
                    "forecast": forecast,
                },
                "demo": asdict(demo),
            }
            return self._revision, result

    @staticmethod
    def _air_mapping(air: Any) -> dict[str, float]:
        return {
            "co2_ppm": air.co2_ppm,
            "pm25_ug_m3": air.pm25_ug_m3,
            "temperature_c": air.temperature_c,
            "humidity_percent": air.humidity_percent,
        }

    @staticmethod
    def _fan_mapping(fan: Any) -> dict[str, float | bool]:
        return {
            "enabled": fan.enabled,
            "rpm": fan.rpm,
            "airflow_m3_h": fan.airflow_m3_h,
            "nominal_rpm": fan.nominal_rpm,
            "nominal_airflow_m3_h": fan.nominal_airflow_m3_h,
            "rated_power_w": fan.rated_power_w,
        }

    def tick(self, real_delta_seconds: float) -> None:
        if not math.isfinite(real_delta_seconds) or real_delta_seconds < 0:
            real_delta_seconds = 0.0
        with self._state_lock:
            if self._experiment_end and time.monotonic() >= self._experiment_end:
                self._end_experiment()
            if self._recover_at and time.monotonic() >= self._recover_at:
                self.network.set_demo_offline(False)
                self._recover_at = 0.0
            self._run_actions()
            self._drain_network_events()
            self.simulation.advance(real_delta_seconds)
            completed_ids = self.command_executor.update()
            self.demo.command_applied(completed_ids)
            for command in self.command_executor.active_commands:
                self.demo.command_started(command.command_id)
            now = datetime.now(timezone.utc)
            if completed_ids:
                LOGGER.info("Device command completed from actual state: ids=%s", completed_ids)
                self.network.acknowledge(
                    ControlStateReport.from_state(
                        self.network.device_id,
                        now,
                        self.devices.simulation_state,
                        completed_ids,
                    )
                )
            self.network.publish_actual_state(
                ControlStateReport.from_state(self.network.device_id, now, self.devices.simulation_state)
            )
            monotonic_now = time.monotonic()
            if monotonic_now >= self._next_telemetry_at:
                self.network.publish_telemetry(self._telemetry.build(self.simulation.state, now))
                self._next_telemetry_at = monotonic_now + self.network.config.telemetry_interval_seconds
            self._last_demo_status = self.demo.update(self.simulation.state, self.backend_online)
            self._revision += 1

    def _run_actions(self) -> None:
        while True:
            try:
                action, payload, future = self._actions.get_nowait()
            except queue.Empty:
                return
            if future.cancelled():
                continue
            try:
                result = self._execute_action(action, payload)
            except Exception as exc:
                future.set_exception(exc)
            else:
                future.set_result(result)

    def _apply_room(self, profile: dict) -> None:
        if self._experiment_id or profile == self._telemetry.profile:
            return
        state = self.simulation.state
        previous = self._telemetry.profile
        state.room_volume_m3 = profile["volumeM3"]
        state.environment.infiltration_ach = profile["infiltration"]
        state.environment.co2_generation_l_min_per_person = profile["generationLph"] / 60
        state.outdoor.co2_ppm = profile["outdoorCo2"]
        if profile["mode"] == "manual":
            state.environment.occupancy = profile["manual"]
        elif not previous or any(previous[k] != profile[k] for k in ("id", "typical", "mode")):
            state.environment.occupancy = profile["typical"]
        fans = state.ventilation
        state.ventilation = replace(
            fans, filter_efficiency=profile["filter"] / 100,
            intake=replace(fans.intake, nominal_airflow_m3_h=profile["intake"]),
            exhaust=replace(fans.exhaust, nominal_airflow_m3_h=profile["exhaust"]),
        )
        self._telemetry.profile = profile

    def _end_experiment(self) -> None:
        self._experiment_end = self._recover_at = 0.0
        self._experiment_id = ''
        self.simulation.state.room_volume_m3 = self.config.room.volume_m3
        self.scenarios.apply("normal_room")
        profile = self._telemetry.profile
        if profile:
            self._telemetry.profile = None
            self._apply_room(profile)

    def _execute_action(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        if action == "experiment_stop":
            if self._experiment_id and self._experiment_id == payload.get("id"):
                self._end_experiment()
            return {"active": bool(self._experiment_id)}
        if self._experiment_id:
            raise ValueError("Сначала завершите текущий эксперимент")
        if action == "experiment_start":
            duration, volume, speed = payload.get("seconds"), payload.get("volume"), payload.get("speed")
            co2, identifier = payload.get("co2"), payload.get("id")
            if (not isinstance(identifier, str) or not identifier or type(duration) is not int or not 30 <= duration <= 7200
                    or type(volume) not in (int, float) or not 5 <= volume <= 3000 or speed not in self.simulation.supported_speeds
                    or type(co2) is not int or not 400 <= co2 <= 5000):
                raise ValueError("Недопустимые условия эксперимента")
            preset = self.scenarios.apply(payload.get("scenario"))
            self.demo.stop()
            self.simulation.state.room_volume_m3 = volume
            self.simulation.state.indoor.co2_ppm = co2
            self.simulation.set_speed(speed)
            self._experiment_id = identifier
            self._experiment_end = time.monotonic() + duration
            if preset.backend_offline:
                self._recover_at = time.monotonic() + duration / 2
            if payload.get("partial") is True:
                self.devices.set_exhaust_enabled(True)
            self._next_telemetry_at = time.monotonic()
            state = self.simulation.state
            conditions = {**asdict(preset), "simulation_speed": state.simulation_speed,
                          "sensor_noise_percent": state.sensor_noise_percent,
                          "indoor": self._air_mapping(state.indoor), "outdoor": self._air_mapping(state.outdoor)}
            return {"id": identifier, "run_id": self._run_id, "conditions": conditions}

        if action == "scenario":
            scenario_id = payload.get("scenario_id")
            if not isinstance(scenario_id, str):
                raise ValueError("scenario_id is required")
            self.demo.stop()
            preset = self.scenarios.apply(scenario_id)
            return {"scenario": preset.scenario_id, "title": preset.title}
        if action == "demo_start":
            self.scenarios.prepare_automatic_demo()
            self.demo.start(self.simulation.state)
            return {"active": True}
        if action == "demo_stop":
            self.demo.stop()
            return {"active": False}
        if action == "pause":
            self.simulation.toggle_pause()
            return {"speed": self.simulation.state.simulation_speed}
        if action == "window_open":
            self.devices.request_window_open()
            return {"target_position_percent": self.devices.simulation_state.window.target_position_percent}
        if action == "window_close":
            self.devices.request_window_close()
            return {"target_position_percent": self.devices.simulation_state.window.target_position_percent}
        if action == "intake_toggle":
            self.devices.toggle_intake()
            return {"enabled": self.devices.simulation_state.ventilation.intake.enabled}
        if action == "exhaust_toggle":
            self.devices.toggle_exhaust()
            return {"enabled": self.devices.simulation_state.ventilation.exhaust.enabled}
        if action == "filter_toggle":
            self.devices.toggle_filter()
            return {"enabled": self.devices.simulation_state.ventilation.filter_enabled}
        if action == "speed_step":
            direction = payload.get("direction")
            if type(direction) is not int:
                raise ValueError("direction must be -1 or 1")
            return {"speed": self.developer.step_simulation_speed(direction)}
        if action == "debug_adjust":
            key, direction = payload.get("key"), payload.get("direction")
            if not isinstance(key, str) or type(direction) is not int:
                raise ValueError("debug adjustment requires a key and direction")
            return {"key": key, "value": self.developer.adjust(key, direction)}
        if action == "speed":
            speed = payload.get("speed")
            if isinstance(speed, bool) or not isinstance(speed, (int, float)):
                raise ValueError("speed must be a number")
            self.simulation.set_speed(float(speed))
            return {"speed": self.simulation.state.simulation_speed}
        if action == "debug_set":
            key, value = payload.get("key"), payload.get("value")
            if not isinstance(key, str) or isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError("debug action requires a key and numeric value")
            actual = self.developer.set_value(key, float(value))
            return {"key": key, "value": actual}
        raise ValueError(f"unsupported simulator action: {action}")

    def _drain_network_events(self) -> None:
        state = self.devices.simulation_state
        for event in self.network.drain_events():
            if isinstance(event, CommandReceived):
                self.command_executor.enqueue(event.command)
                self.demo.command_received(event.command.command_id)
            elif isinstance(event, AcknowledgementAccepted):
                self.command_executor.acknowledgement_accepted(event.command_ids)
                self.demo.acknowledgement_accepted(event.command_ids)
            elif isinstance(event, BackendStatusUpdate):
                self.backend_online = event.online
                self.backend_message = event.message
                state.controller.online = event.online
                state.controller.last_seen_at = event.last_seen_at
                if event.forecast is not None:
                    self.forecast = self._forecast_mapping(event.forecast)
            elif isinstance(event, TelemetryAccepted):
                self.last_telemetry_at = event.accepted_at
                if event.profile:
                    self._apply_room(event.profile)
                if event.forecast is not None:
                    self.forecast = self._forecast_mapping(event.forecast)
                self.demo.forecast_received(event.forecast)

    @staticmethod
    def _forecast_mapping(forecast: Any) -> dict[str, Any]:
        return {
            "predicted_co2_15min": forecast.predicted_co2_15min,
            "target_time": forecast.target_time,
            "model_name": forecast.model_name,
            "model_version": forecast.model_version,
        }

    def _run(self) -> None:
        step = self.config.physics.fixed_step_seconds
        deadline = time.monotonic()
        while not self._stopping.is_set():
            delay = deadline - time.monotonic()
            if delay > 0:
                self._stopping.wait(delay)
                continue
            self.tick(step)
            deadline += step
            now = time.monotonic()
            if now - deadline > step * 4:
                deadline = now + step
