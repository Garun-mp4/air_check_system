CREATE TABLE IF NOT EXISTS room_profiles (
  id text PRIMARY KEY, volume_m3 numeric(8,2) UNIQUE NOT NULL CHECK (volume_m3>0)
);
INSERT INTO room_profiles VALUES ('default',48),('cad-r02',80.64) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS experiment_runs (
  id uuid PRIMARY KEY,
  profile_id text REFERENCES room_profiles(id),
  name text NOT NULL, goal text NOT NULL, source text NOT NULL CHECK (source IN ('real','simulator')),
  device_id text NOT NULL, config jsonb NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(), deadline timestamptz NOT NULL,
  stopped_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS single_recording ON experiment_runs(device_id) WHERE stopped_at IS NULL;
CREATE TABLE IF NOT EXISTS experiment_events (
  id bigserial PRIMARY KEY, run_id uuid NOT NULL REFERENCES experiment_runs(id),
  at timestamptz NOT NULL DEFAULT clock_timestamp(), kind text NOT NULL, details jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS experiment_timeline ON experiment_events(run_id,at,id);

-- Copy only the fields needed by the protocol. Normal history cleanup must not remove evidence.
CREATE OR REPLACE FUNCTION record_experiment_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run experiment_runs%ROWTYPE;
  detail jsonb;
  topic text;
BEGIN
  SELECT * INTO run FROM experiment_runs WHERE stopped_at IS NULL AND deadline>clock_timestamp() LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='measurements' THEN
    IF NEW.data_source<>run.source OR NEW.historical_only OR NEW.timestamp<run.started_at THEN RETURN NEW; END IF;
    topic:='measurement';
    detail:=jsonb_build_object('id',NEW.id,'time',NEW.timestamp,'co2',NEW.indoor_co2,'pm25',NEW.indoor_pm25,
      'temperature',NEW.indoor_temperature,'humidity',NEW.indoor_humidity,'window',NEW.window_open,
      'fans',NEW.ventilation_on,'limit',NEW.co2_limit);
  ELSIF TG_TABLE_NAME='device_telemetry' THEN
    IF NEW.data_source<>run.source OR NEW.device_id<>run.device_id OR NEW.delivery_kind='archive' THEN RETURN NEW; END IF;
    topic:='telemetry';
    detail:=jsonb_build_object('time',NEW.sampled_at,'sequence',NEW.sequence,'sensors',NEW.payload->'sensors','actuators',NEW.payload->'actuators');
  ELSIF TG_TABLE_NAME='predictions' THEN
    IF NEW.data_source<>run.source OR NEW.source_timestamp IS NULL OR NEW.source_timestamp<run.started_at THEN RETURN NEW; END IF;
    topic:='forecast';
    detail:=jsonb_build_object('co2',NEW.predicted_co2,'target',NEW.target_time,'version',NEW.model_version,'sample',NEW.measurement_id);
  ELSIF TG_TABLE_NAME='recommendations' THEN
    IF NOT EXISTS(SELECT 1 FROM measurements WHERE id=NEW.measurement_id AND data_source=run.source AND timestamp>=run.started_at) THEN RETURN NEW; END IF;
    topic:='advice';
    detail:=jsonb_build_object('sample',NEW.measurement_id,'message',NEW.message,'reason',NEW.reason);
  ELSE
    IF NEW.device_id<>run.device_id OR NEW.created_at<run.started_at OR
      NOT EXISTS(SELECT 1 FROM runtime_device_modes WHERE device_id=run.device_id AND data_source=run.source) THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND NEW.status=OLD.status THEN RETURN NEW; END IF;
    topic:='command';
    detail:=jsonb_build_object('id',NEW.id,'target',NEW.target,'desired',NEW.desired_state,'status',NEW.status,
      'reason',NEW.reason,'source',NEW.source,'created',NEW.created_at,'ack',NEW.applied_at);
  END IF;
  INSERT INTO experiment_events(run_id,kind,details) VALUES(run.id,topic,detail);
  RETURN NEW;
END $$;
DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['measurements','predictions','recommendations','device_telemetry','actuator_commands'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS experiment_capture ON %I',relation_name);
    EXECUTE format('CREATE TRIGGER experiment_capture AFTER INSERT %s ON %I FOR EACH ROW EXECUTE FUNCTION record_experiment_event()',
      CASE WHEN relation_name='actuator_commands' THEN 'OR UPDATE OF status' ELSE '' END,relation_name);
  END LOOP;
END $$;
