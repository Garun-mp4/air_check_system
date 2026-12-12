import time, threading
from datetime import datetime, timedelta
import pytest
import jobs
from jobs import ModelJobs, BusyError
from test_modeling import make_measurements
from feature_schema import build_training_rows
from modeling import train_and_evaluate
from predict import Predictor

def finished(manager):
    for _ in range(200):
        status=manager.status()['job']
        if status['status'] in ('failed', 'succeeded'):
            # The worker publishes the result before releasing the file lock.
            try:
                lease = manager._lease()
            except BusyError:
                pass
            else:
                lease.close()
                return status
        time.sleep(.05)
    pytest.fail('training did not finish')

def test_training_purges_future_labels(tmp_path):
    report=train_and_evaluate(build_training_rows(make_measurements(160)),tmp_path)
    assert report['purged_rows']>0
    assert datetime.fromisoformat(report['train_last_target'])<datetime.fromisoformat(report['test_start'])

def test_job_activation_failed_training_and_rollback(tmp_path):
    path=tmp_path/'model.joblib'; manager=ModelJobs(path)
    measurements=[{**m,'data_source':'simulator'} for m in make_measurements(160)]
    first=manager.submit(measurements,'simulator')
    assert finished(manager)['status']=='succeeded'
    assert Predictor(path).info()['model_version']==first['id']
    original=path.read_bytes()
    manager.submit(measurements,'real')
    assert finished(manager)['status']=='failed'
    assert path.read_bytes()==original
    second=manager.submit(measurements,'simulator')
    assert finished(manager)['status']=='succeeded'
    assert Predictor(path).info()['model_version']==second['id']
    manager.rollback()
    assert Predictor(path).info()['model_version']==first['id']
    assert Predictor(path).info()['training']['source']=='simulator'

def test_real_candidate_that_cannot_beat_persistence_preserves_active_model(tmp_path):
    manager = ModelJobs(tmp_path / "model.joblib")
    measurements = make_measurements(310)
    start = datetime.fromisoformat(measurements[0]["timestamp"])
    # A full day of synthetic samples exercises the real-source admission path.
    for index, row in enumerate(measurements):
        row["timestamp"] = (start + timedelta(minutes=5 * index)).isoformat()
        row["data_source"] = "real"
    first = manager.submit(measurements, "real")
    assert finished(manager)["status"] == "succeeded"
    original = manager.path.read_bytes()

    # With a flat holdout, keeping the current reading has zero error.
    plateau = measurements[230]["indoor"]["co2"]
    for row in measurements[230:]:
        row["indoor"]["co2"] = plateau
    rejected = manager.submit(measurements, "real")

    result = finished(manager)
    assert result["id"] == rejected["id"]
    assert result["status"] == "failed"
    assert "не улучшает RMSE" in result["error"]
    assert manager.path.read_bytes() == original
    assert Predictor(manager.path).info()["model_version"] == first["id"]
    assert not manager.status()["rollback_available"]


def test_concurrent_submit_and_rollback_rejected_without_loss(tmp_path,monkeypatch):
    entered=threading.Event(); release=threading.Event()
    actual=jobs.train_and_evaluate
    def blocked(*args,**kwargs):
        entered.set(); release.wait(5); return actual(*args,**kwargs)
    monkeypatch.setattr(jobs,'train_and_evaluate',blocked)
    manager=ModelJobs(tmp_path/'model.joblib')
    manager.submit(make_measurements(160),'unknown'); assert entered.wait(2)
    try:
        with pytest.raises(BusyError): manager.submit([], 'real')
        with pytest.raises(BusyError): manager.rollback()
    finally: release.set()
    assert finished(manager)['status']=='succeeded'
    recovered=ModelJobs(manager.path)
    assert recovered.status()['job']['status']=='succeeded'

def test_abandoned_task_marked_failed_on_restart(tmp_path):
    manager=ModelJobs(tmp_path/'model.joblib')
    manager._save({'status':'running','id':'abandoned'})
    assert ModelJobs(manager.path).status()['job']['status']=='failed'

def test_management_routes_require_separate_token(monkeypatch):
    import app
    from http.server import ThreadingHTTPServer
    from urllib.request import Request, urlopen
    from urllib.error import HTTPError
    token='management-secret-'+'x'*32
    monkeypatch.setenv('ML_MANAGEMENT_TOKEN',token)
    server=ThreadingHTTPServer(('127.0.0.1',0),app.RequestHandler)
    thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start()
    try:
        for route in ('status','train','rollback'):
            request=Request(f'http://127.0.0.1:{server.server_port}/management/{route}',data=None if route=='status' else b'{}')
            with pytest.raises(HTTPError) as error: urlopen(request,timeout=2)
            assert error.value.code==401
    finally: server.shutdown();server.server_close();thread.join()


def test_review_does_not_publish_without_matching_approval(tmp_path):
    manager = ModelJobs(tmp_path/'model.joblib')
    task = manager.submit([{**r, 'data_source':'simulator'} for r in make_measurements(160)], 'simulator', review=True)
    for _ in range(300):
        if manager.status()['job']['status'] == 'review':
            try: lease = manager._lease()
            except BusyError: pass
            else:
                lease.close()
                break
        time.sleep(.05)
    assert not manager.path.exists()
    with pytest.raises(ValueError): manager.activate('stale')
    manager.activate(task['id'])
    assert Predictor(manager.path).info()['model_version'] == task['id']
    with pytest.raises(ValueError): manager.activate(task['id'])
