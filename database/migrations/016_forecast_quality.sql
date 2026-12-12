-- Store the persistence forecast and policy at the origin, before raw retention runs.
CREATE TABLE IF NOT EXISTS forecast_results (
  prediction_id bigint PRIMARY KEY,
  source text NOT NULL, model_version text NOT NULL, horizon integer NOT NULL,
  target_time timestamptz NOT NULL, forecast double precision NOT NULL,
  baseline double precision, critical double precision,
  actual double precision, actual_at timestamptz, actual_id bigint
);
CREATE INDEX IF NOT EXISTS forecast_results_source_time ON forecast_results(source,target_time);

CREATE OR REPLACE FUNCTION register_prediction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source_timestamp IS NOT NULL AND NEW.created_at <= NEW.target_time THEN
    INSERT INTO forecast_results(prediction_id,source,model_version,horizon,target_time,forecast,baseline,critical,actual,actual_at,actual_id)
    SELECT NEW.id,NEW.data_source,NEW.model_version,round(extract(epoch FROM NEW.target_time-NEW.source_timestamp)/60),
      NEW.target_time,NEW.predicted_co2,m.indoor_co2,m.co2_limit,a.indoor_co2,a.timestamp,a.id
    FROM (SELECT 1) seed LEFT JOIN measurements m ON m.id=NEW.measurement_id AND m.data_source=NEW.data_source
    LEFT JOIN LATERAL (
      SELECT * FROM measurements WHERE data_source=NEW.data_source
        AND timestamp BETWEEN NEW.target_time-interval '60 seconds' AND NEW.target_time+interval '60 seconds'
        AND timestamp<=clock_timestamp()
      ORDER BY abs(extract(epoch FROM timestamp-NEW.target_time)),id LIMIT 1
    ) a ON true;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION match_prediction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE forecast_results SET actual=NEW.indoor_co2,actual_at=NEW.timestamp,actual_id=NEW.id
    WHERE source=NEW.data_source AND target_time BETWEEN NEW.timestamp-interval '60 seconds' AND NEW.timestamp+interval '60 seconds'
    AND (actual_id IS NULL OR (abs(extract(epoch FROM NEW.timestamp-target_time)),NEW.id) <
                              (abs(extract(epoch FROM actual_at-target_time)),actual_id));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS score_prediction ON predictions;
CREATE TRIGGER score_prediction AFTER INSERT ON predictions FOR EACH ROW EXECUTE FUNCTION register_prediction();
DROP TRIGGER IF EXISTS score_measurement ON measurements;
CREATE TRIGGER score_measurement AFTER INSERT ON measurements FOR EACH ROW EXECUTE FUNCTION match_prediction();

INSERT INTO forecast_results(prediction_id,source,model_version,horizon,target_time,forecast,baseline,critical,actual,actual_at,actual_id)
SELECT p.id,p.data_source,p.model_version,round(extract(epoch FROM p.target_time-p.source_timestamp)/60),
  p.target_time,p.predicted_co2,m.indoor_co2,m.co2_limit,a.indoor_co2,a.timestamp,a.id
FROM predictions p LEFT JOIN measurements m ON m.id=p.measurement_id AND m.data_source=p.data_source
LEFT JOIN LATERAL (
  SELECT * FROM measurements WHERE data_source=p.data_source
    AND timestamp BETWEEN p.target_time-interval '60 seconds' AND p.target_time+interval '60 seconds'
    AND timestamp<=clock_timestamp()
  ORDER BY abs(extract(epoch FROM timestamp-p.target_time)),id LIMIT 1
) a ON true WHERE p.source_timestamp IS NOT NULL AND p.created_at<=p.target_time
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS forecast_daily (
  day date NOT NULL, source text NOT NULL, model_version text NOT NULL, horizon integer NOT NULL,
  total bigint NOT NULL, matches bigint NOT NULL, absolute_error double precision NOT NULL,
  squared_error double precision NOT NULL, baseline_squared double precision NOT NULL, pairs bigint NOT NULL,
  misses bigint NOT NULL, PRIMARY KEY(day,source,model_version,horizon)
);
CREATE OR REPLACE FUNCTION archive_forecast_results(cutoff timestamptz) RETURNS void LANGUAGE sql AS $$
  WITH expired AS (
    DELETE FROM forecast_results WHERE target_time < least(cutoff, now()-interval '61 seconds') RETURNING *
  )
  INSERT INTO forecast_daily
    SELECT (target_time AT TIME ZONE 'UTC')::date,source,model_version,horizon,count(*),count(actual),
      coalesce(sum(abs(forecast-actual)),0),coalesce(sum((forecast-actual)^2),0),
      coalesce(sum((baseline-actual)^2),0),count(baseline-actual),count(*) FILTER(WHERE actual>=critical AND forecast<critical)
    FROM expired GROUP BY 1,2,3,4
  ON CONFLICT(day,source,model_version,horizon) DO UPDATE SET
    total=forecast_daily.total+excluded.total, matches=forecast_daily.matches+excluded.matches,
    absolute_error=forecast_daily.absolute_error+excluded.absolute_error,
    squared_error=forecast_daily.squared_error+excluded.squared_error,
    baseline_squared=forecast_daily.baseline_squared+excluded.baseline_squared,
    pairs=forecast_daily.pairs+excluded.pairs, misses=forecast_daily.misses+excluded.misses;
$$;
