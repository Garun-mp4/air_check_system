"""Regression tests for the two durable archives; all test writes roll back."""

def test_quality_matches_nearest_same_source_and_archives_once(postgres_db):
    result = postgres_db.psql("""
    BEGIN;
    TRUNCATE history_watermark,forecast_results,forecast_daily,measurements CASCADE;
    INSERT INTO measurements(timestamp,indoor_co2,indoor_temperature,indoor_humidity,indoor_pm25,
      outdoor_temperature,outdoor_humidity,outdoor_pm25,window_open,data_source,co2_limit)
      VALUES(now()-interval '25 minutes',750,23,45,5,21,50,6,false,'real',1000);
    INSERT INTO predictions(created_at,source_timestamp,measurement_id,target_time,predicted_co2,model_name,model_version,data_source)
      SELECT timestamp,timestamp,id,now()-interval '5 minutes',950,'test','v1','real' FROM measurements;
    INSERT INTO measurements(timestamp,indoor_co2,indoor_temperature,indoor_humidity,indoor_pm25,
      outdoor_temperature,outdoor_humidity,outdoor_pm25,window_open,data_source,co2_limit)
      SELECT now()-interval '5 minutes'+offset_s*interval '1 second',ppm,23,45,5,21,50,6,false,src,1100
      FROM (VALUES (0,600,'simulator'),(61,700,'real'),(60,900,'real'),(-2,1050,'real')) x(offset_s,ppm,src);
    SELECT horizon,baseline,critical,actual FROM forecast_results;
    DELETE FROM measurements;
    SELECT archive_forecast_results(now());
    SELECT archive_forecast_results(now());
    SELECT total,matches,absolute_error,squared_error,baseline_squared,pairs,misses FROM forecast_daily;
    ROLLBACK;
    """)
    assert result.stdout.strip().splitlines() == ['20|750|1000|1050', '', '', '1|1|100|10000|90000|1|1']


def test_experiment_preserves_confirmations_after_raw_cleanup(postgres_db):
    result = postgres_db.psql("""
    BEGIN;
    INSERT INTO actuator_states(device_id) VALUES('research-node');
    INSERT INTO runtime_device_modes(device_id,data_source) VALUES('research-node','simulator');
    INSERT INTO experiment_runs(id,name,goal,source,device_id,config,started_at,deadline)
      VALUES(gen_random_uuid(),'Test','','simulator','research-node','{}',now()-interval '1 minute',now()+interval '1 hour');
    INSERT INTO actuator_commands(device_id,target,desired_state,source,reason,batch_id)
      VALUES('research-node','intake',true,'automatic','test','research-batch');
    UPDATE actuator_commands SET status='applied',applied_at=clock_timestamp() WHERE device_id='research-node';
    DELETE FROM actuator_commands WHERE device_id='research-node';
    SELECT kind,details->>'status' FROM experiment_events ORDER BY id;
    ROLLBACK;
    """)
    assert result.stdout.strip().splitlines() == ['command|pending', 'command|applied']
