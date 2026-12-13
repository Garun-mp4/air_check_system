ALTER TABLE measurements ADD COLUMN IF NOT EXISTS room jsonb;
CREATE INDEX IF NOT EXISTS room_history ON measurements(data_source, (room->>'profileId'), "timestamp" DESC) WHERE room IS NOT NULL;

CREATE TABLE IF NOT EXISTS room_settings (
  device_id text NOT NULL, source text NOT NULL CHECK (source IN ('real','simulator')),
  profile_id text NOT NULL, profile jsonb NOT NULL, active boolean NOT NULL DEFAULT false,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(device_id,source,profile_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS selected_room ON room_settings(device_id,source) WHERE active;

CREATE TABLE IF NOT EXISTS room_camera (
  device_id text PRIMARY KEY, captured_at timestamptz NOT NULL, result jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS room_studies (
  id bigserial PRIMARY KEY, device_id text NOT NULL, source text NOT NULL, profile_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), report jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS room_studies_by_device ON room_studies(device_id,source,id DESC);

CREATE OR REPLACE FUNCTION capture_room_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO experiment_events(run_id,kind,details)
  SELECT id,'room',NEW.room || jsonb_build_object('sample',NEW.id,'time',NEW.timestamp)
  FROM experiment_runs WHERE stopped_at IS NULL AND deadline>clock_timestamp() AND source=NEW.data_source
    AND NEW.timestamp>=started_at AND device_id=NEW.room->>'deviceId';
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS room_capture ON measurements;
CREATE TRIGGER room_capture AFTER INSERT ON measurements FOR EACH ROW
WHEN (NEW.room IS NOT NULL AND NOT NEW.historical_only) EXECUTE FUNCTION capture_room_context();
